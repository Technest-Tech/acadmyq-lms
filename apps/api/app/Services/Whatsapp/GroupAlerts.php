<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Jobs\FlagOverdueReportsJob;
use App\Services\Crm\SalesSections;
use App\Support\AcademyUrl;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\GroupRoster;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * The engine behind WhatsApp group alerts: every minute, for every academy with a linked group,
 * notice what became true, write it down once, and get it into the group.
 *
 * One run, per academy:
 *
 *   1. DETECT — ask each group's alert types what is currently true (a lesson started, a lesson is
 *      still unmarked N minutes in, money landed…) and insert one `whatsapp_group_alerts` row per
 *      (group, type, subject). The unique index makes re-detection free.
 *   2. RETIRE — an alert that stopped being true before it went out (the teacher marked the lesson,
 *      the report got written) is SKIPPED; one too old to be worth sending is EXPIRED.
 *   3. CLAIM + SEND — only while the number is connected. Due rows are claimed atomically, batched
 *      into one message per (group, type), and handed to the gateway, which answers on enqueue.
 *   4. CONFIRM — the gateway reports "sent" once WhatsApp took the message and "delivered" once a
 *      member's phone got it (webhook → {@see applyStatus()}). A message that has sat QUEUED with no
 *      word for a few minutes is looked up on the gateway; one it has lost goes back for a resend.
 *
 * Every instant this class compares is written from PHP with an explicit offset (see TS): the
 * Postgres session runs in another zone than the app, and a naive bind would shift a window by hours.
 * HTTP never runs inside a tenant transaction — each phase commits before the gateway is called.
 */
final class GroupAlerts
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    /**
     * How every instant is bound: an explicit offset (a naive string is read in the Postgres session's
     * zone) and microseconds (`toIso8601String()` drops them, which sorts a row written earlier in the
     * same second AFTER "now").
     */
    private const TS = 'Y-m-d\TH:i:s.uP';

    /** Tries per alert before it stays FAILED for good. */
    public const MAX_ATTEMPTS = 5;

    /**
     * A QUEUED message with no webhook after this long is looked up on the gateway. Short on purpose:
     * the gateway can report "sent" before this run has recorded the message id, and that report then
     * matches no row — the lookup is what heals it. Asking about a message still waiting its turn
     * costs one local request and changes nothing.
     */
    private const CONFIRM_AFTER_MINUTES = 3;

    /** A SENDING claim this old belongs to a run that died between claiming and recording. */
    private const STALE_CLAIM_MINUTES = 5;

    private const CLAIM_LIMIT = 150;

    private const DETECT_LIMIT = 500;

    /** Local hour an unpaid-invoice reminder goes out on its day — office hours, not the midnight close. */
    private const PAYMENT_REMINDER_HOUR = 10;

    /**
     * Lesson reminders are handed to the gateway a few at a time, keeping its queue about two
     * minutes deep. The gateway paces a number to some five messages a minute, keeps its queue in
     * memory and never gives up on an item — so a burst handed over whole would announce "starting
     * now" long after the fact, and past the daily cap, in the small hours. Held back here a
     * reminder can still be retired: the lesson gets cancelled, or its time passes.
     */
    private const REMINDER_QUEUE_DEPTH = 10;

    /** How many reminders one run may hand over when the gateway does not report its queue. */
    private const REMINDER_BLIND_BATCH = 5;

    /** Reminders stop at this share of the number's daily cap: bills and reports need the rest. */
    private const REMINDER_DAILY_SHARE = 0.9;

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly GroupAlertMessage $messages,
        private readonly LessonGroupReminders $reminders,
    ) {}

    /**
     * @return array<string, array{detected:int, messages:int, confirmed:int}>
     */
    public function run(?string $onlyAcademyId = null, ?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $results = [];

        foreach ($this->academyIds($onlyAcademyId) as $academyId) {
            try {
                $results[$academyId] = $this->runForAcademy($academyId, $now);
            } catch (Throwable $e) {
                // One academy's bad data must not starve every academy after it in the loop.
                Log::error('whatsapp group alerts: academy run failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        return $results;
    }

    /**
     * @return array{detected:int, messages:int, confirmed:int}
     */
    public function runForAcademy(string $academyId, CarbonImmutable $now): array
    {
        $result = ['detected' => 0, 'messages' => 0, 'confirmed' => 0];

        $setup = $this->inAcademy($academyId, function () use ($academyId): ?array {
            $groups = $this->activeGroups($academyId);
            // Private lesson reminders need no group; everything else does.
            if ($groups === [] && ! $this->reminders->privateLive($academyId) && Desks::trialReminders($academyId) === null) {
                return null;
            }
            // A paused or unsold WhatsApp module stops the alerts; the groups stay linked for when it returns.
            $capabilities = Entitlement::resolve($academyId)['capabilities'];
            if (! in_array('whatsapp.automation', $capabilities, true)) {
                return null;
            }

            return [
                'groups' => $groups,
                'timezone' => $this->timezone($academyId),
                'token' => $this->sender->tokenFor($academyId),
                'reminders' => in_array('whatsapp.group_reminders', $capabilities, true) ? $this->reminders->settings($academyId) : null,
                // An academy that asks for no lesson report (a learning centre) is never told one is late.
                'reports' => FlagOverdueReportsJob::wantsLessonReports($capabilities),
                // Group lessons exist only for an academy holding the feature (docs/groups §4).
                // A centre's alert: nothing new starts firing for any other academy holding groups.
                'group_lessons' => in_array('groups', $capabilities, true) && in_array('centre', $capabilities, true),
                // An academy whose desks have numbers of their own (`whatsapp.desks`); null for
                // every other academy, which sends everything from its one number as it always has.
                'routes' => Desks::routes($academyId),
                'trials' => Desks::trialReminders($academyId),
            ];
        });

        if ($setup === null) {
            return $result;
        }
        if ($setup['routes'] !== null) {
            return $this->runRouted($academyId, $setup, $now);
        }

        $token = $setup['token'];
        $probe = $token !== null ? $this->client->status($token) : null;
        $connected = ($probe['status'] ?? null) === 'CONNECTED';
        $reminderBudget = $connected ? $this->reminderBudget($probe) : 0;

        [$detected, $claimed] = $this->inAcademy($academyId, function () use ($academyId, $setup, $connected, $reminderBudget, $now): array {
            [$inserted, $candidates] = $this->detect($academyId, $setup['groups'], $now, $setup['reminders'], $setup['reports'], $setup['group_lessons'], $setup['trials']);
            $this->retire($academyId, $setup['groups'], $candidates, $now, $this->privateOn($setup['reminders']), $setup['trials'] !== null);
            $this->recoverStaleClaims($academyId, $now);

            if (! $connected) {
                return [$inserted, []];
            }

            return [$inserted, [
                ...$this->claim($academyId, $now, reminders: false),
                ...($reminderBudget > 0 ? $this->claim($academyId, $now, reminders: true, limit: $reminderBudget) : []),
            ]];
        });
        $result['detected'] = $detected;

        if ($connected && $token !== null) {
            $outcomes = $this->dispatch($token, $setup['groups'], $claimed, $setup['timezone'], $now, $setup['reminders']['language'] ?? 'ar', [
                'reminder_text' => $setup['reminders']['reminder_text'] ?? null,
                'starting_text' => $setup['reminders']['starting_text'] ?? null,
            ]);
            if ($outcomes !== []) {
                $this->inAcademy($academyId, fn () => $this->record($academyId, $setup['groups'], $outcomes, $now));
            }
            $result['messages'] = count($outcomes);
            $result['confirmed'] = $this->confirm($academyId, $token, $now);
        }

        return $result;
    }

    /**
     * The same run for an academy whose desks send from numbers of their own ({@see Desks}).
     * What is owed is worked out once; then each number, the academy's own and every extra one,
     * takes only what is its to send: the destinations that name it, and the private reminders of
     * the desk it belongs to. A number that is down holds back its own messages and nobody else's.
     *
     * @param  array<string, mixed>  $setup
     * @return array{detected:int, messages:int, confirmed:int}
     */
    private function runRouted(string $academyId, array $setup, CarbonImmutable $now): array
    {
        $routes = $setup['routes'];
        $result = ['detected' => 0, 'messages' => 0, 'confirmed' => 0];

        $result['detected'] = $this->inAcademy($academyId, function () use ($academyId, $setup, $now): int {
            [$inserted, $candidates] = $this->detect($academyId, $setup['groups'], $now, $setup['reminders'], $setup['reports'], $setup['group_lessons'], $setup['trials']);
            $this->retire($academyId, $setup['groups'], $candidates, $now, $this->privateOn($setup['reminders']), $setup['trials'] !== null);
            $this->recoverStaleClaims($academyId, $now);

            return $inserted;
        });

        // The academy's own number first (line null), then each extra one.
        foreach ([null => $setup['token']] + $routes['lines'] as $lineId => $token) {
            $lineId = $lineId === '' ? null : (string) $lineId;
            if ($token === null) {
                continue;
            }
            $probe = $this->client->status($token);
            if (($probe['status'] ?? null) !== 'CONNECTED') {
                continue;
            }
            $scope = [
                'groups' => array_values(array_map(
                    fn (object $g): string => (string) $g->id,
                    array_filter($setup['groups'], fn (object $g): bool => $this->lineOf($g, $routes) === $lineId),
                )),
                'lesson' => $routes['lesson'] === $lineId,
                'trial' => $routes['trial'] === $lineId,
            ];
            $budget = $this->reminderBudget($probe);
            $claimed = $this->inAcademy($academyId, fn (): array => [
                ...$this->claim($academyId, $now, reminders: false, scope: $scope),
                ...($budget > 0 ? $this->claim($academyId, $now, reminders: true, limit: $budget, scope: $scope) : []),
            ]);
            $outcomes = $this->dispatch($token, $setup['groups'], $claimed, $setup['timezone'], $now, $setup['reminders']['language'] ?? 'ar', [
                'reminder_text' => $setup['reminders']['reminder_text'] ?? null,
                'starting_text' => $setup['reminders']['starting_text'] ?? null,
            ]);
            if ($outcomes !== []) {
                $this->inAcademy($academyId, fn () => $this->record($academyId, $setup['groups'], $outcomes, $now, $lineId, routed: true));
            }
            $result['messages'] += count($outcomes);
            $result['confirmed'] += $this->confirm($academyId, $token, $now, $lineId, routed: true);
        }

        return $result;
    }

    /**
     * The number that posts to a destination: the one it names, while that number can be used;
     * else the academy's own (null).
     *
     * @param  array{lines: array<string, string>}  $routes
     */
    private function lineOf(object $group, array $routes): ?string
    {
        $lineId = isset($group->send_line_id) ? (string) $group->send_line_id : null;

        return $lineId !== null && isset($routes['lines'][$lineId]) ? $lineId : null;
    }

    /**
     * Send the operator's test message into a group right now, through the same ledger and the
     * same delivery tracking as a real alert — so "test worked" means the real path works.
     *
     * @return array{ok: bool, error: ?string, alert: ?object}
     */
    public function sendTest(string $academyId, string $groupId, ?string $sentBy, CarbonImmutable $now, bool $lessonReminders = false): array
    {
        $setup = $this->inAcademy($academyId, function () use ($academyId, $groupId): ?array {
            $group = $this->activeGroups($academyId)[$groupId] ?? null;

            return $group === null ? null : [
                'group' => $group,
                'timezone' => $this->timezone($academyId),
                'token' => Desks::tokenForGroup($academyId, $group, $this->sender->tokenFor($academyId)),
                // The number the test leaves from, when the academy's desks have their own.
                'line' => ($routes = Desks::routes($academyId)) !== null ? [$this->lineOf($group, $routes)] : null,
            ];
        });

        if ($setup === null) {
            return ['ok' => false, 'error' => 'group_inactive', 'alert' => null];
        }
        $token = $setup['token'];
        if ($token === null || $this->client->sessionStatus($token) !== 'CONNECTED') {
            return ['ok' => false, 'error' => 'not_connected', 'alert' => null];
        }

        $group = $setup['group'];
        $claimed = $this->inAcademy($academyId, function () use ($academyId, $group, $sentBy, $now, $lessonReminders): array {
            $id = (string) Str::uuid();
            DB::table('whatsapp_group_alerts')->insert([
                'id' => $id,
                'academy_id' => $academyId,
                'group_id' => $group->id,
                'event_type' => GroupAlertCatalog::TEST,
                'subject_key' => $id,
                'payload' => json_encode(['label' => $group->label ?? $group->name, 'by' => $sentBy, 'lesson_reminders' => $lessonReminders], JSON_UNESCAPED_UNICODE),
                'due_at' => $now->format(self::TS),
                'status' => 'PENDING',
                'next_attempt_at' => $now->format(self::TS),
                'updated_at' => $now->format(self::TS),
            ]);

            return $this->claim($academyId, $now, [$id]);
        });

        $groups = [$group->id => $group];
        $outcomes = $this->dispatch($token, $groups, $claimed, $setup['timezone'], $now);
        $this->inAcademy($academyId, fn () => $this->record($academyId, $groups, $outcomes, $now, $setup['line'][0] ?? null, routed: $setup['line'] !== null));

        $alert = $this->inAcademy($academyId, fn () => DB::table('whatsapp_group_alerts')
            ->where('id', $claimed[0]->id ?? '')
            ->first());

        $outcome = $outcomes[0] ?? null;

        return ['ok' => (bool) ($outcome['ok'] ?? false), 'error' => $outcome['error'] ?? null, 'alert' => $alert];
    }

    /**
     * Apply a delivery report from the gateway to every alert that rode that WhatsApp message. Runs
     * inside the caller's academy context. States only move forward: a late "sent" never downgrades
     * a DELIVERED row.
     *
     * @return int rows changed
     */
    public function applyStatus(string $messageId, string $status, ?string $error, CarbonImmutable $now): int
    {
        $iso = $now->format(self::TS);
        $rows = fn () => DB::table('whatsapp_group_alerts')->where('provider_message_id', $messageId);

        return match (strtolower($status)) {
            'sent' => $rows()->where('status', 'QUEUED')
                ->update(['status' => 'SENT', 'sent_at' => $iso, 'error' => null, 'updated_at' => $iso]),
            'delivered' => $this->markDelivered($rows, $iso),
            'read', 'played' => $this->markDelivered($rows, $iso)
                + $rows()->where('status', 'DELIVERED')->whereNull('read_at')->update(['read_at' => $iso, 'updated_at' => $iso]),
            'failed' => $rows()->whereIn('status', ['QUEUED', 'SENT'])
                ->update(['status' => 'FAILED', 'error' => $error ?? 'send_failed', 'next_attempt_at' => $iso, 'updated_at' => $iso]),
            default => 0,
        };
    }

    // =========================================================================
    // 1 — Detect
    // =========================================================================

    /**
     * @param  array<string, object>  $groups
     * @param  array{lead_minutes: int, at_start: bool, language: string}|null  $reminders  null = the academy does not have lesson reminders
     * @return array{0: int, 1: array<string, array<string, array<string, true>>>} inserted count, and
     *                                                                             group → type → subject set
     */
    private function detect(string $academyId, array $groups, CarbonImmutable $now, ?array $reminders = null, bool $reports = true, bool $groupLessons = true, ?array $trials = null): array
    {
        $inserted = 0;
        $candidates = [];

        foreach ($groups as $group) {
            foreach ($group->events as $type) {
                $floor = $this->floorFor($group, $type);
                $found = match ($type) {
                    GroupAlertCatalog::SESSION_STARTED => $this->sessionsStarted($academyId, $floor, $now),
                    GroupAlertCatalog::SESSION_NOT_MARKED => $this->sessionsNotMarked($academyId, $floor, $group->settings['not_marked_after_minutes'], $now),
                    GroupAlertCatalog::GROUP_LESSON_NOT_MARKED => $groupLessons ? $this->groupLessonsNotMarked($academyId, $floor, $group->settings['not_marked_after_minutes'], $now) : [],
                    GroupAlertCatalog::REPORT_OVERDUE => $reports ? $this->reportsOverdue($academyId, $floor, $group->settings['report_overdue_hours'], $now) : [],
                    GroupAlertCatalog::TRIAL_STARTED => $this->ownTrials($academyId, $group, $this->trialsStarted($academyId, $floor, $now)),
                    GroupAlertCatalog::TRIAL_NOT_MARKED => $this->ownTrials($academyId, $group, $this->trialsNotMarked($academyId, $floor, $group->settings['not_marked_after_minutes'], $now)),
                    GroupAlertCatalog::PACKAGE_LOW => $this->packageNotifications($academyId, 'PACKAGE_LOW', GroupAlertCatalog::PACKAGE_LOW, $floor, $now),
                    GroupAlertCatalog::PACKAGE_ENDED => $this->packageNotifications($academyId, 'PACKAGE_COMPLETED', GroupAlertCatalog::PACKAGE_ENDED, $floor, $now),
                    GroupAlertCatalog::SUBSCRIPTION_FINISHED => $this->subscriptionNotifications($academyId, GroupAlertCatalog::SUBSCRIPTION_FINISHED, $floor, $now),
                    GroupAlertCatalog::SUBSCRIPTION_UNPAID => $this->subscriptionNotifications($academyId, GroupAlertCatalog::SUBSCRIPTION_UNPAID, $floor, $now),
                    GroupAlertCatalog::PAYMENT_RECEIVED => $this->payments($academyId, $floor, $now),
                    GroupAlertCatalog::PAYMENT_OVERDUE => $this->paymentsOverdue($academyId, $floor, $group->settings['payment_reminder_days'], $now),
                    default => [],
                };

                $candidates[$group->id][$type] = [];
                if ($found === []) {
                    continue;
                }

                $rows = [];
                foreach ($found as $hit) {
                    $candidates[$group->id][$type][$hit['subject']] = true;
                    $rows[] = [
                        'id' => (string) Str::uuid(),
                        'academy_id' => $academyId,
                        'group_id' => $group->id,
                        'event_type' => $type,
                        'subject_key' => $hit['subject'],
                        'payload' => json_encode($hit['payload'], JSON_UNESCAPED_UNICODE),
                        'due_at' => $hit['due_at']->format(self::TS),
                        'status' => 'PENDING',
                        'next_attempt_at' => $now->format(self::TS),
                        'updated_at' => $now->format(self::TS),
                    ];
                }

                $inserted += DB::table('whatsapp_group_alerts')->insertOrIgnore($rows);
            }
        }

        if ($reminders !== null || $trials !== null) {
            $rows = [];
            $due = [
                ...($reminders !== null ? $this->reminders->due($academyId, $groups, $reminders, $now) : []),
                // The sales desk's own reminders of a trial lesson ({@see Desks}): a twin of a
                // reminder already owed above lands on the same ledger row and is sent once.
                ...($trials !== null ? $this->reminders->dueTrials($academyId, $groups, $trials, $now) : []),
            ];
            foreach ($due as $hit) {
                $candidates[$this->targetKey($hit['group_id'], $hit['phone'])][$hit['type']][$hit['subject']] = true;
                $rows[] = [
                    'id' => (string) Str::uuid(),
                    'academy_id' => $academyId,
                    'group_id' => $hit['group_id'],
                    'recipient_phone' => $hit['phone'],
                    'recipient_kind' => $hit['recipient_kind'],
                    'recipient_name' => $hit['recipient_name'],
                    'event_type' => $hit['type'],
                    'subject_key' => $hit['subject'],
                    'payload' => json_encode($hit['payload'], JSON_UNESCAPED_UNICODE),
                    'due_at' => $hit['due_at']->format(self::TS),
                    'status' => 'PENDING',
                    'next_attempt_at' => $now->format(self::TS),
                    'updated_at' => $now->format(self::TS),
                ];
            }
            foreach (array_chunk($rows, 500) as $chunk) {
                $inserted += DB::table('whatsapp_group_alerts')->insertOrIgnore($chunk);
            }
        }

        return [$inserted, $candidates];
    }

    /**
     * Lessons whose start time has come and that are still just "scheduled" — not already marked,
     * and not waiting on a cancellation the owner has yet to approve.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function sessionsStarted(string $academyId, CarbonImmutable $floor, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::SESSION_STARTED]));

        $rows = $this->sessionQuery($academyId)
            ->where('se.status', 'SCHEDULED')
            ->where('se.scheduled_at_utc', '>=', $lower->format(self::TS))
            ->where('se.scheduled_at_utc', '<=', $now->format(self::TS))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))
                ->from('session_cancellation_requests as r')
                ->whereColumn('r.session_id', 'se.id')
                ->where('r.status', 'PENDING')
                ->where('r.request_type', 'CANCEL'))
            ->get();

        return $rows->map(fn (object $s): array => [
            'subject' => (string) $s->id,
            'due_at' => CarbonImmutable::parse($s->scheduled_at_utc),
            'payload' => $this->sessionPayload($s),
        ])->all();
    }

    /**
     * Lessons N minutes past their start that nobody has marked — no attendance, no absence, no
     * cancellation, no pending request from the teacher (a request IS the teacher acting), and no
     * supervisor who pressed "Following" (someone is already on it, so there is nobody to remind).
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function sessionsNotMarked(string $academyId, CarbonImmutable $floor, int $afterMinutes, CarbonImmutable $now): array
    {
        $lowerDue = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::SESSION_NOT_MARKED]));

        $rows = $this->sessionQuery($academyId)
            ->where('se.status', 'SCHEDULED')
            ->where('se.scheduled_at_utc', '>=', $lowerDue->subMinutes($afterMinutes)->format(self::TS))
            ->where('se.scheduled_at_utc', '<=', $now->subMinutes($afterMinutes)->format(self::TS))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))
                ->from('session_cancellation_requests as r')
                ->whereColumn('r.session_id', 'se.id')
                ->where('r.status', 'PENDING'))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))
                ->from('session_follow_ups as f')
                ->whereColumn('f.session_id', 'se.id'))
            ->get();

        return $rows->map(fn (object $s): array => [
            'subject' => (string) $s->id,
            'due_at' => CarbonImmutable::parse($s->scheduled_at_utc)->addMinutes($afterMinutes),
            'payload' => $this->sessionPayload($s),
        ])->all();
    }

    /**
     * Group lessons (docs/groups) that ended N minutes ago with no sheet saved — still SCHEDULED,
     * not cancelled. One lesson is one row whatever the class size, so this is one line per class.
     * The teacher is the lesson's own (a substitute, when one took it).
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function groupLessonsNotMarked(string $academyId, CarbonImmutable $floor, int $afterMinutes, CarbonImmutable $now): array
    {
        $lowerDue = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::GROUP_LESSON_NOT_MARKED]));

        $rows = DB::table('class_group_lessons as l')
            ->join('class_groups as g', 'g.id', '=', 'l.group_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'l.teacher_id')
            ->where('l.academy_id', $academyId)
            ->where('l.status', 'SCHEDULED')
            ->where('g.status', 'ACTIVE')
            // Nobody enrolled on that date: no sheet is owed, so nothing to chase.
            ->whereRaw(GroupRoster::hasStudentsSql('l'))
            // A coarse bound on the raw column keeps the calendar index in play; the exact due-time
            // window below it is what decides.
            ->where('l.scheduled_at_utc', '>=', $lowerDue->subMinutes($afterMinutes)->subDay()->format(self::TS))
            ->where('l.scheduled_at_utc', '<=', $now->format(self::TS))
            ->whereRaw('l.scheduled_at_utc + make_interval(mins => l.duration_minutes + ?) <= ?::timestamptz', [$afterMinutes, $now->format(self::TS)])
            ->whereRaw('l.scheduled_at_utc + make_interval(mins => l.duration_minutes + ?) >= ?::timestamptz', [$afterMinutes, $lowerDue->format(self::TS)])
            ->orderBy('l.scheduled_at_utc')
            ->limit(self::DETECT_LIMIT)
            ->select([
                'l.id', 'l.scheduled_at_utc', 'l.duration_minutes', 'l.occurrence_local_date',
                'g.name as group_name', 'g.level as group_level', 'te.full_name as teacher',
                DB::raw('(select count(*) from class_group_members m join students st on st.id = m.student_id
                          where m.group_id = l.group_id and m.joined_on <= l.occurrence_local_date
                            and (m.left_on is null or m.left_on > l.occurrence_local_date)
                            and st.deleted_at is null) as expected'),
            ])
            ->get();

        return $rows->map(fn (object $l): array => [
            'subject' => (string) $l->id,
            'due_at' => CarbonImmutable::parse($l->scheduled_at_utc)->addMinutes((int) $l->duration_minutes + $afterMinutes),
            'payload' => [
                'group' => $l->group_name,
                'level' => $l->group_level,
                'teacher' => $l->teacher,
                'starts_at' => CarbonImmutable::parse($l->scheduled_at_utc)->utc()->format(self::TS),
                'duration_minutes' => (int) $l->duration_minutes,
                'expected' => (int) $l->expected,
            ],
        ])->all();
    }

    /**
     * Lessons marked as held (attended, or a free lesson) with no report N hours after they ended.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function reportsOverdue(string $academyId, CarbonImmutable $floor, int $hours, CarbonImmutable $now): array
    {
        $graceMinutes = $hours * 60;
        $lowerDue = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::REPORT_OVERDUE]));

        $rows = $this->sessionQuery($academyId)
            ->whereIn('se.status', ['ATTENDED', 'FREE'])
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))
                ->from('session_reports as sr')
                ->whereColumn('sr.session_id', 'se.id'))
            // A coarse bound on the raw column keeps the calendar index in play; the exact due-time
            // window below it is what decides.
            ->where('se.scheduled_at_utc', '>=', $lowerDue->subMinutes($graceMinutes)->subDay()->format(self::TS))
            ->where('se.scheduled_at_utc', '<=', $now->format(self::TS))
            ->whereRaw('se.scheduled_at_utc + make_interval(mins => se.duration_minutes + ?) <= ?::timestamptz', [$graceMinutes, $now->format(self::TS)])
            ->whereRaw('se.scheduled_at_utc + make_interval(mins => se.duration_minutes + ?) >= ?::timestamptz', [$graceMinutes, $lowerDue->format(self::TS)])
            ->get();

        return $rows->map(fn (object $s): array => [
            'subject' => (string) $s->id,
            'due_at' => CarbonImmutable::parse($s->scheduled_at_utc)->addMinutes((int) $s->duration_minutes + $graceMinutes),
            'payload' => $this->sessionPayload($s),
        ])->all();
    }

    /**
     * Free trials whose slot has arrived and that are still just "scheduled". A trial is not a
     * `sessions` row (a lead has no student_id), so it is read from its own table.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function trialsStarted(string $academyId, CarbonImmutable $floor, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::TRIAL_STARTED]));

        $rows = $this->trialQuery($academyId)
            ->where('tr.scheduled_at_utc', '>=', $lower->format(self::TS))
            ->where('tr.scheduled_at_utc', '<=', $now->format(self::TS))
            ->get();
        $link = AcademyUrl::origin($academyId).'/trials';

        return $rows->map(fn (object $t): array => [
            'subject' => (string) $t->id,
            'due_at' => CarbonImmutable::parse($t->scheduled_at_utc),
            'payload' => $this->trialPayload($t, $link),
            'section' => $t->section,
        ])->all();
    }

    /**
     * Free trials that ENDED N minutes ago with no decision recorded — neither attended nor
     * no-show, nor cancelled or rescheduled (a reschedule moves the slot, which drops it out of the
     * window, and the retire step then skips the waiting alert).
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function trialsNotMarked(string $academyId, CarbonImmutable $floor, int $afterMinutes, CarbonImmutable $now): array
    {
        $lowerDue = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::TRIAL_NOT_MARKED]));

        $rows = $this->trialQuery($academyId)
            // Coarse bound on the raw column first (a trial is at most 600 minutes), exact window below.
            ->where('tr.scheduled_at_utc', '>=', $lowerDue->subMinutes($afterMinutes + 600)->format(self::TS))
            ->where('tr.scheduled_at_utc', '<=', $now->format(self::TS))
            ->whereRaw('tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes + ?) <= ?::timestamptz', [$afterMinutes, $now->format(self::TS)])
            ->whereRaw('tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes + ?) >= ?::timestamptz', [$afterMinutes, $lowerDue->format(self::TS)])
            ->get();
        $link = AcademyUrl::origin($academyId).'/trials';

        return $rows->map(fn (object $t): array => [
            'subject' => (string) $t->id,
            'due_at' => CarbonImmutable::parse($t->scheduled_at_utc)->addMinutes((int) $t->duration_minutes + $afterMinutes),
            'payload' => $this->trialPayload($t, $link),
            'section' => $t->section,
        ])->all();
    }

    /**
     * The centre's subscription engine raises SUBSCRIPTION_FINISHED / SUBSCRIPTION_UNPAID owner
     * notifications (the notification type IS the alert type), deduped per subscription; relayed
     * the way the package ones are.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function subscriptionNotifications(string $academyId, string $type, CarbonImmutable $floor, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[$type]));
        $frontend = AcademyUrl::origin($academyId);

        $rows = DB::table('notifications as n')
            ->leftJoin('centre_subscriptions as cs', 'cs.id', '=', 'n.subject_id')
            ->leftJoin('students as st', 'st.id', '=', 'cs.student_id')
            ->leftJoin('guardians as g', 'g.id', '=', 'st.guardian_id')
            ->leftJoin('invoices as i', 'i.id', '=', 'cs.invoice_id')
            ->where('n.academy_id', $academyId)
            ->where('n.type', $type)
            // A removed student's block is no news for the staff group.
            ->whereNull('st.deleted_at')
            ->where('n.created_at', '>=', $lower->format(self::TS))
            ->orderBy('n.created_at')
            ->limit(self::DETECT_LIMIT)
            ->get([
                'n.id', 'n.created_at', 'n.data', 'cs.label', 'cs.course', 'cs.lessons_sold', 'cs.sequence_no',
                'st.full_name as student', 'g.full_name as guardian', 'g.whatsapp_phone as guardian_phone',
                'i.status as invoice_status', 'i.public_token as invoice_token', 'i.total_minor', 'i.amount_paid_minor', 'i.currency',
            ]);

        return $rows->map(function (object $n) use ($frontend): array {
            $data = json_decode((string) $n->data, true) ?: [];
            $unpaidInvoice = $n->invoice_token !== null && ! in_array($n->invoice_status, ['PAID', 'VOID'], true) && (int) $n->total_minor > (int) $n->amount_paid_minor;

            return [
                'subject' => (string) $n->id,
                'due_at' => CarbonImmutable::parse($n->created_at),
                'payload' => [
                    'student' => $n->student ?? ($data['student_name'] ?? null),
                    'label' => $n->label ?? ($data['label'] ?? null),
                    'course' => $n->course ?? ($data['course'] ?? null),
                    'sequence_no' => $n->sequence_no !== null ? (int) $n->sequence_no : ($data['sequence_no'] ?? null),
                    'lessons_sold' => $n->lessons_sold !== null ? (int) $n->lessons_sold : ($data['lessons_sold'] ?? null),
                    'guardian' => $n->guardian,
                    'guardian_phone' => $n->guardian_phone,
                    'outstanding_minor' => $data['outstanding_minor'] ?? null,
                    'currency' => $data['currency'] ?? $n->currency,
                    'invoice_url' => $unpaidInvoice ? $frontend.'/i/'.$n->invoice_token : null,
                ],
            ];
        })->all();
    }

    /**
     * The package engine already raises PACKAGE_LOW / PACKAGE_COMPLETED owner notifications, deduped
     * per package; this relays them rather than re-deriving balances a second way.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function packageNotifications(string $academyId, string $notificationType, string $alertType, CarbonImmutable $floor, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[$alertType]));
        $frontend = AcademyUrl::origin($academyId);

        $rows = DB::table('notifications as n')
            ->leftJoin('lesson_packages as p', 'p.id', '=', 'n.subject_id')
            ->leftJoin('students as st', 'st.id', '=', 'p.student_id')
            ->leftJoin('guardians as g', 'g.id', '=', 'st.guardian_id')
            ->leftJoin('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->where('n.academy_id', $academyId)
            ->where('n.type', $notificationType)
            // A removed student's package is no news for the staff group.
            ->whereNull('st.deleted_at')
            ->where('n.created_at', '>=', $lower->format(self::TS))
            ->orderBy('n.created_at')
            ->limit(self::DETECT_LIMIT)
            ->get([
                'n.id', 'n.created_at', 'n.data', 'p.label',
                'st.full_name as student', 'g.full_name as guardian', 'g.whatsapp_phone as guardian_phone',
                'i.status as invoice_status', 'i.public_token as invoice_token',
            ]);

        return $rows->map(function (object $n) use ($frontend): array {
            $data = json_decode((string) $n->data, true) ?: [];
            $unpaidInvoice = $n->invoice_token !== null && ! in_array($n->invoice_status, ['PAID', 'VOID'], true);

            return [
                'subject' => (string) $n->id,
                'due_at' => CarbonImmutable::parse($n->created_at),
                'payload' => [
                    'student' => $n->student ?? ($data['student_name'] ?? null),
                    'label' => $n->label ?? ($data['label'] ?? null),
                    'guardian' => $n->guardian,
                    'guardian_phone' => $n->guardian_phone,
                    'minutes_left' => $data['minutes_left'] ?? null,
                    'lesson_minutes' => $data['lesson_minutes'] ?? null,
                    'reason' => $data['reason'] ?? null,
                    'minutes_consumed' => $data['minutes_consumed'] ?? null,
                    'minutes_overdrawn' => $data['minutes_overdrawn'] ?? null,
                    'invoice_url' => $unpaidInvoice ? $frontend.'/i/'.$n->invoice_token : null,
                ],
            ];
        })->all();
    }

    /**
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function payments(string $academyId, CarbonImmutable $floor, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::PAYMENT_RECEIVED]));

        $rows = DB::table('invoice_payment_events as e')
            ->join('invoices as i', 'i.id', '=', 'e.invoice_id')
            ->leftJoin('guardians as g', 'g.id', '=', 'i.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'i.student_id')
            ->where('e.academy_id', $academyId)
            ->where('e.occurred_at', '>=', $lower->format(self::TS))
            ->orderBy('e.occurred_at')
            ->limit(self::DETECT_LIMIT)
            ->get([
                'e.id', 'e.occurred_at', 'e.amount_minor', 'e.paid_total_minor', 'e.invoice_total_minor',
                'e.currency', 'e.status_after', 'e.payment_method', 'i.period_month', 'i.period_year',
                DB::raw('coalesce(g.full_name, s.full_name, i.payer_name) as payer'),
            ]);

        return $rows->map(fn (object $e): array => [
            'subject' => (string) $e->id,
            'due_at' => CarbonImmutable::parse($e->occurred_at),
            'payload' => [
                'payer' => $e->payer,
                'amount_minor' => (int) $e->amount_minor,
                'paid_total_minor' => (int) $e->paid_total_minor,
                'invoice_total_minor' => (int) $e->invoice_total_minor,
                'currency' => trim((string) $e->currency),
                'status' => (string) $e->status_after,
                'method' => $e->payment_method,
                'period' => $e->period_month !== null ? $e->period_month.'/'.$e->period_year : null,
            ],
        ])->all();
    }

    /**
     * Invoices still owed money, one reminder per invoice per cycle. An invoice falls due when it is
     * closed (the month-end close is the "pay on the 1st") or when its pay link is sent, whichever
     * came first; from that local date, a reminder is due every `$everyDays` days at
     * PAYMENT_REMINDER_HOUR. The cycle number is part of the subject, so each cycle is its own alert
     * while the unique index still makes re-detection free — and the moment the invoice is paid it
     * stops being a candidate, so an unsent reminder is SKIPPED and no further cycle is raised.
     *
     * @return list<array{subject: string, due_at: CarbonImmutable, payload: array<string,mixed>}>
     */
    private function paymentsOverdue(string $academyId, CarbonImmutable $floor, int $everyDays, CarbonImmutable $now): array
    {
        $lower = $this->later($floor, $now->subMinutes(GroupAlertCatalog::MAX_AGE_MINUTES[GroupAlertCatalog::PAYMENT_OVERDUE]));
        $timezone = $this->timezone($academyId);
        $today = $now->setTimezone($timezone)->startOfDay();
        $frontend = AcademyUrl::origin($academyId);

        // least() skips nulls: whichever of "closed" / "sent" happened first.
        $dueFrom = 'least(i.closed_at, i.sent_at)';

        $rows = DB::table('invoices as i')
            ->leftJoin('guardians as g', 'g.id', '=', 'i.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'i.student_id')
            ->where('i.academy_id', $academyId)
            ->whereIn('i.status', ['OPEN', 'CLOSED', 'PARTIALLY_PAID'])
            ->whereColumn('i.total_minor', '>', 'i.amount_paid_minor')
            ->whereRaw("{$dueFrom} <= ?::timestamptz", [$now->format(self::TS)])
            ->orderByRaw($dueFrom)
            ->limit(self::DETECT_LIMIT)
            ->get([
                'i.id', 'i.total_minor', 'i.amount_paid_minor', 'i.currency', 'i.public_token',
                'i.period_month', 'i.period_year',
                DB::raw("{$dueFrom} as due_from"),
                DB::raw('coalesce(g.full_name, s.full_name, i.payer_name) as payer'),
                DB::raw('coalesce(g.whatsapp_phone, s.whatsapp_phone) as payer_phone'),
            ]);

        $found = [];
        foreach ($rows as $i) {
            $dueDay = CarbonImmutable::parse($i->due_from)->setTimezone($timezone)->startOfDay();
            $cycle = intdiv((int) $dueDay->diff($today)->days, $everyDays);

            // The latest cycle whose reminder time has arrived; cycle 0 is the due day itself.
            $dueAt = $dueDay->addDays($cycle * $everyDays)->setTime(self::PAYMENT_REMINDER_HOUR, 0);
            if ($dueAt->greaterThan($now)) {
                $cycle--;
                $dueAt = $dueDay->addDays($cycle * $everyDays)->setTime(self::PAYMENT_REMINDER_HOUR, 0);
            }
            if ($cycle < 1 || $dueAt->lessThan($lower)) {
                continue;
            }

            $found[] = [
                'subject' => $i->id.':'.$cycle,
                'due_at' => $dueAt,
                'payload' => [
                    'payer' => $i->payer,
                    'payer_phone' => $i->payer_phone,
                    'remaining_minor' => (int) $i->total_minor - (int) $i->amount_paid_minor,
                    'paid_minor' => (int) $i->amount_paid_minor,
                    'total_minor' => (int) $i->total_minor,
                    'currency' => trim((string) $i->currency),
                    'period' => $i->period_month !== null ? $i->period_month.'/'.$i->period_year : null,
                    'days_late' => $cycle * $everyDays,
                    'invoice_url' => $frontend.'/i/'.$i->public_token,
                ],
            ];
        }

        return $found;
    }

    private function sessionQuery(string $academyId): Builder
    {
        return DB::table('sessions as se')
            ->join('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->where('se.academy_id', $academyId)
            ->whereNull('st.deleted_at')
            ->orderBy('se.scheduled_at_utc')
            ->limit(self::DETECT_LIMIT)
            ->select(['se.id', 'se.scheduled_at_utc', 'se.duration_minutes', 'st.full_name as student', 'te.full_name as teacher']);
    }

    /** Still-SCHEDULED, live trials joined to whoever they are for (student, CRM lead or inline prospect). */
    private function trialQuery(string $academyId): Builder
    {
        return DB::table('trials as tr')
            ->leftJoin('teachers as te', 'te.id', '=', 'tr.teacher_id')
            ->leftJoin('students as st', 'st.id', '=', 'tr.student_id')
            ->leftJoin('crm_leads as cl', 'cl.id', '=', 'tr.lead_id')
            ->where('tr.academy_id', $academyId)
            ->where('tr.status', 'SCHEDULED')
            ->whereNull('tr.deleted_at')
            ->orderBy('tr.scheduled_at_utc')
            ->limit(self::DETECT_LIMIT)
            ->select([
                'tr.id', 'tr.scheduled_at_utc', 'tr.duration_minutes', 'te.full_name as teacher', 'cl.department as section',
                DB::raw('coalesce(st.full_name, cl.full_name, tr.lead_name) as student'),
                DB::raw('coalesce(st.whatsapp_phone, cl.whatsapp_phone, tr.lead_whatsapp) as phone'),
            ]);
    }

    /**
     * The trials a group hears about: all of them, unless it is the group of one sales section
     * ({@see SalesSections}), which hears about its own leads'.
     *
     * @param  list<array<string, mixed>>  $found
     * @return list<array<string, mixed>>
     */
    private function ownTrials(string $academyId, object $group, array $found): array
    {
        if ($found === [] || ($group->desk ?? null) !== Desks::SALES) {
            return $found;
        }
        $reaches = [];

        return array_values(array_filter($found, fn (array $hit): bool => $reaches[(string) $hit['section']] ??= SalesSections::reaches($academyId, (string) $group->jid, $hit['section'])));
    }

    /** @return array<string,mixed> */
    private function trialPayload(object $t, string $link): array
    {
        return $this->sessionPayload($t) + ['phone' => $t->phone, 'link' => $link];
    }

    /** @return array<string,mixed> */
    private function sessionPayload(object $s): array
    {
        return [
            'student' => $s->student,
            'teacher' => $s->teacher,
            'starts_at' => CarbonImmutable::parse($s->scheduled_at_utc)->utc()->format(self::TS),
            'duration_minutes' => (int) $s->duration_minutes,
        ];
    }

    // =========================================================================
    // 2 — Retire
    // =========================================================================

    /**
     * @param  array<string, object>  $groups
     * @param  array<string, array<string, array<string, true>>>  $candidates
     */
    private function retire(string $academyId, array $groups, array $candidates, CarbonImmutable $now, bool $privateOn = false, bool $trialsOn = false): void
    {
        $iso = $now->format(self::TS);

        foreach (GroupAlertCatalog::MAX_AGE_MINUTES as $type => $maxAge) {
            DB::table('whatsapp_group_alerts')
                ->where('academy_id', $academyId)
                ->where('event_type', $type)
                ->whereIn('status', ['PENDING', 'FAILED'])
                ->where('attempts', '<', self::MAX_ATTEMPTS)
                ->where('due_at', '<', $now->subMinutes($maxAge)->format(self::TS))
                ->update(['status' => 'EXPIRED', 'updated_at' => $iso]);
        }

        // A reminder ahead of a lesson has missed its moment once the lesson starts, however close
        // to the start it fell due. EXPIRED, not SKIPPED: the family was owed it and did not get it.
        DB::table('whatsapp_group_alerts')
            ->where('academy_id', $academyId)
            ->where('event_type', GroupAlertCatalog::LESSON_REMINDER)
            ->whereIn('status', ['PENDING', 'FAILED'])
            ->where('attempts', '<', self::MAX_ATTEMPTS)
            ->whereRaw("(payload->>'starts_at')::timestamptz <= ?::timestamptz", [$iso])
            ->update(['status' => 'EXPIRED', 'updated_at' => $iso]);

        $open = DB::table('whatsapp_group_alerts')
            ->where('academy_id', $academyId)
            ->whereIn('status', ['PENDING', 'FAILED'])
            ->where('attempts', '<', self::MAX_ATTEMPTS)
            ->where('event_type', '<>', GroupAlertCatalog::TEST)
            ->limit(2000)
            ->get(['id', 'group_id', 'recipient_phone', 'event_type', 'subject_key']);

        $disabled = [];
        $resolved = [];
        foreach ($open as $row) {
            // A private lesson reminder: owed while private reminders are launched and the lesson
            // still stands, like its group twin.
            if ($row->group_id === null) {
                // A trial's reminder is owed while either the academy's private reminders or the
                // sales desk's trial reminders are on.
                if (! $privateOn && ! ($trialsOn && str_starts_with((string) $row->subject_key, 'trial:'))) {
                    $disabled[] = $row->id;
                } elseif (! isset($candidates[$this->targetKey(null, (string) $row->recipient_phone)][$row->event_type][$row->subject_key])) {
                    $resolved[] = $row->id;
                }

                continue;
            }

            $group = $groups[(string) $row->group_id] ?? null;
            // A lesson reminder is not a ticked alert: whether it is still owed is all that counts.
            $ticked = $group !== null && (in_array($row->event_type, $group->events, true)
                || in_array($row->event_type, GroupAlertCatalog::LESSON_REMINDERS, true));
            if ($group === null || ! $ticked) {
                $disabled[] = $row->id;
            } elseif (in_array($row->event_type, GroupAlertCatalog::CONDITIONAL, true)
                && ! isset($candidates[$group->id][$row->event_type][$row->subject_key])) {
                $resolved[] = $row->id;
            }
        }

        foreach ([['alert_turned_off', $disabled], ['no_longer_true', $resolved]] as [$reason, $ids]) {
            foreach (array_chunk($ids, 500) as $chunk) {
                DB::table('whatsapp_group_alerts')->whereIn('id', $chunk)
                    ->update(['status' => 'SKIPPED', 'error' => $reason, 'updated_at' => $iso]);
            }
        }
    }

    private function recoverStaleClaims(string $academyId, CarbonImmutable $now): void
    {
        DB::table('whatsapp_group_alerts')
            ->where('academy_id', $academyId)
            ->where('status', 'SENDING')
            ->where('updated_at', '<', $now->subMinutes(self::STALE_CLAIM_MINUTES)->format(self::TS))
            ->update(['status' => 'PENDING', 'updated_at' => $now->format(self::TS)]);
    }

    // =========================================================================
    // 3 — Claim, send, record
    // =========================================================================

    /**
     * How many lesson reminders the gateway has room for right now: what keeps its queue shallow, and
     * never past the share of the day's sends they may use. A gateway that does not report its queue
     * gets a small fixed batch.
     *
     * @param  array{status: string, queue_depth: ?int, sent_today: ?int, daily_cap: ?int}|null  $probe
     */
    private function reminderBudget(?array $probe): int
    {
        if (($probe['queue_depth'] ?? null) === null) {
            return self::REMINDER_BLIND_BATCH;
        }

        $room = self::REMINDER_QUEUE_DEPTH - $probe['queue_depth'];
        if (($probe['daily_cap'] ?? null) !== null) {
            $room = min($room, (int) floor($probe['daily_cap'] * self::REMINDER_DAILY_SHARE) - (int) $probe['sent_today'] - $probe['queue_depth']);
        }

        return max(0, $room);
    }

    /**
     * Atomically take due alerts for this run. `skip locked` + the status flip mean two overlapping
     * runs can never both send the same row. Lesson reminders are claimed apart from everything else
     * ($reminders true/false), to their own budget: a "starting now" goes first, because the one
     * ahead of a later lesson can still afford to wait and it cannot.
     *
     * @param  list<string>|null  $onlyIds
     * @return list<object>
     */
    private function claim(string $academyId, CarbonImmutable $now, ?array $onlyIds = null, ?bool $reminders = null, int $limit = self::CLAIM_LIMIT, ?array $scope = null): array
    {
        $iso = $now->format(self::TS);
        $filter = '';
        $bindings = [$academyId, self::MAX_ATTEMPTS, $iso];

        if ($onlyIds !== null) {
            if ($onlyIds === []) {
                return [];
            }
            $filter = ' and id in ('.implode(',', array_fill(0, count($onlyIds), '?')).')';
            $bindings = [...$bindings, ...$onlyIds];
        }
        if ($reminders !== null) {
            $filter .= ' and event_type '.($reminders ? 'in' : 'not in')." ('".implode("', '", GroupAlertCatalog::LESSON_REMINDERS)."')";
        }
        if ($scope !== null) {
            // One number's share ({@see runRouted}): its destinations, and the private reminders
            // of its desk — a trial's are the sales desk's, every other lesson's the supervision desk's.
            $parts = [];
            if ($scope['groups'] !== []) {
                $parts[] = 'group_id in ('.implode(',', array_fill(0, count($scope['groups']), '?')).')';
                $bindings = [...$bindings, ...$scope['groups']];
            }
            if ($scope['trial']) {
                $parts[] = "(group_id is null and subject_key like 'trial:%')";
            }
            if ($scope['lesson']) {
                $parts[] = "(group_id is null and subject_key not like 'trial:%')";
            }
            if ($parts === []) {
                return [];
            }
            $filter .= ' and ('.implode(' or ', $parts).')';
        }
        $order = $reminders === true ? "(event_type = '".GroupAlertCatalog::LESSON_STARTING."') desc, due_at" : 'due_at';
        $bindings[] = $limit;
        $bindings[] = $iso;

        // Materialized: as a plain `in (select … limit n)` the planner may run the subquery again for
        // each outer row, and the update then takes more rows than the limit allows.
        return DB::select(<<<SQL
            with picked as materialized (
              select id from whatsapp_group_alerts
               where academy_id = ?
                 and status in ('PENDING', 'FAILED')
                 and attempts < ?
                 and next_attempt_at <= ?{$filter}
               order by {$order}
               limit ?
               for update skip locked
            )
            update whatsapp_group_alerts a
               set status = 'SENDING', attempts = a.attempts + 1, updated_at = ?
              from picked
             where a.id = picked.id
            returning a.id, a.group_id, a.recipient_phone, a.recipient_kind, a.recipient_name, a.event_type, a.subject_key, a.payload, a.due_at, a.attempts
        SQL, $bindings);
    }

    /**
     * Batch claimed alerts into one message per (target, type) — split past MAX_ITEMS — and hand each
     * to the gateway. A target is a group, or a phone for a private lesson reminder (written in the
     * academy's reminder language). No database work here: the caller records the outcomes in its
     * own transaction.
     *
     * @param  array<string, object>  $groups
     * @param  list<object>  $claimed
     * @return list<array{group_id: ?string, phone: ?string, recipient_kind: ?string, event_type: string, ids: list<string>, ok: bool, message_id: ?string, error: ?string}>
     */
    private function dispatch(string $token, array $groups, array $claimed, string $timezone, CarbonImmutable $now, string $directLanguage = 'ar', array $reminderTexts = []): array
    {
        $batches = [];
        foreach ($claimed as $row) {
            $phone = isset($row->recipient_phone) ? (string) $row->recipient_phone : null;
            $groupId = $row->group_id !== null ? (string) $row->group_id : null;
            $batches[$this->targetKey($groupId, $phone).'|'.$row->event_type][] = $row;
        }

        $outcomes = [];
        foreach ($batches as $rows) {
            usort($rows, fn (object $a, object $b): int => strcmp((string) $a->due_at, (string) $b->due_at));
            $first = $rows[0];
            $type = (string) $first->event_type;
            $phone = $first->group_id === null ? (string) $first->recipient_phone : null;
            $group = $phone === null ? ($groups[(string) $first->group_id] ?? null) : null;
            $target = [
                'group_id' => $phone === null ? (string) $first->group_id : null,
                'phone' => $phone,
                'recipient_kind' => $phone !== null ? (string) $first->recipient_kind : null,
            ];

            foreach (array_chunk($rows, GroupAlertMessage::MAX_ITEMS) as $chunk) {
                $ids = array_map(fn (object $r): string => (string) $r->id, $chunk);

                if ($phone === null && $group === null) {
                    $outcomes[] = $target + ['event_type' => $type, 'ids' => $ids, 'ok' => false, 'message_id' => null, 'error' => 'group_unavailable'];

                    continue;
                }

                $text = $this->messages->compose(
                    $type,
                    array_map(fn (object $r): array => json_decode((string) $r->payload, true) ?: [], $chunk),
                    $group !== null ? $group->language : $directLanguage,
                    $timezone,
                    ($group !== null ? $group->settings : GroupAlertCatalog::DEFAULT_SETTINGS) + $reminderTexts,
                    $now,
                );

                $res = $this->client->sendMessage($token, $group !== null ? $group->jid : (string) $phone, $text);
                $outcomes[] = $target + [
                    'event_type' => $type,
                    'ids' => $ids,
                    'ok' => $res['ok'] && $res['message_id'] !== null,
                    'message_id' => $res['message_id'],
                    'error' => $res['ok'] && $res['message_id'] === null ? 'no_message_id' : $res['error'],
                ];
            }
        }

        return $outcomes;
    }

    /**
     * @param  array<string, object>  $groups
     * @param  list<array{group_id: ?string, phone?: ?string, recipient_kind?: ?string, event_type: string, ids: list<string>, ok: bool, message_id: ?string, error: ?string}>  $outcomes
     */
    private function record(string $academyId, array $groups, array $outcomes, CarbonImmutable $now, ?string $lineId = null, bool $routed = false): void
    {
        $iso = $now->format(self::TS);

        foreach ($outcomes as $o) {
            if ($o['ok']) {
                DB::table('whatsapp_group_alerts')->whereIn('id', $o['ids'])->update([
                    'status' => 'QUEUED',
                    'provider_message_id' => $o['message_id'],
                    'queued_at' => $iso,
                    'error' => null,
                    'updated_at' => $iso,
                    // The number it left from: only that number can be asked what became of it.
                    ...($routed ? ['send_line_id' => $lineId] : []),
                ]);
            } else {
                // Back off 1, 2, 4… minutes (capped) so a flapping session is not hammered every run.
                DB::table('whatsapp_group_alerts')->whereIn('id', $o['ids'])->update([
                    'status' => 'FAILED',
                    'error' => $o['error'] ?? 'send_failed',
                    'next_attempt_at' => DB::raw("'".$iso."'::timestamptz + make_interval(mins => least(30, power(2, greatest(attempts - 1, 0))::int))"),
                    'updated_at' => $iso,
                ]);
            }

            // Every WhatsApp message the platform sends is in the send log — group alerts included —
            // so the Super Admin activity feed and per-client counts stay whole. Its own savepoint: a
            // rejected insert poisons the surrounding Postgres transaction even when PHP catches it,
            // and the delivery record above matters more than the log line.
            $private = ($o['phone'] ?? null) !== null;
            try {
                DB::transaction(fn () => DB::table('automation_send_log')->insert([
                    'id' => (string) Str::uuid(),
                    'academy_id' => $academyId,
                    'automation_type' => $private ? 'TYPE2_LESSON' : 'GROUP_ALERT',
                    'channel' => 'WHATSAPP',
                    'transport' => 'WASENDER',
                    'recipient_kind' => $private ? (string) $o['recipient_kind'] : 'GROUP',
                    'recipient_phone' => $private ? $o['phone'] : ($groups[$o['group_id']]->jid ?? null),
                    'template_key' => $o['event_type'],
                    'ref_type' => $private ? 'lesson_reminder' : 'whatsapp_group',
                    'ref_id' => $private ? null : $o['group_id'],
                    'status' => $o['ok'] ? 'SENT' : 'FAILED',
                    'error' => $o['ok'] ? null : $o['error'],
                    'provider_message_id' => $o['message_id'],
                ]));
            } catch (Throwable $e) {
                Log::warning('whatsapp group alerts: send log insert failed', ['err' => $e->getMessage()]);
            }
        }
    }

    // =========================================================================
    // 4 — Confirm
    // =========================================================================

    /**
     * Look up messages the gateway accepted but never reported on. A restart empties its in-memory
     * queue, and without this those alerts would read "queued" forever.
     */
    private function confirm(string $academyId, string $token, CarbonImmutable $now, ?string $lineId = null, bool $routed = false): int
    {
        $ids = $this->inAcademy($academyId, fn () => DB::table('whatsapp_group_alerts')
            ->where('academy_id', $academyId)
            ->where('status', 'QUEUED')
            ->whereNotNull('provider_message_id')
            ->where('queued_at', '<', $now->subMinutes(self::CONFIRM_AFTER_MINUTES)->format(self::TS))
            // Asked of the number it left from: another number knows nothing of it, and "unknown"
            // would read as lost and send it again.
            ->when($routed, fn ($q) => $lineId === null ? $q->whereNull('send_line_id') : $q->where('send_line_id', $lineId))
            ->distinct()
            ->limit(25)
            ->pluck('provider_message_id')
            ->map(fn ($id) => (string) $id)
            ->all());

        $changed = 0;
        foreach ($ids as $messageId) {
            $state = $this->client->messageState($token, $messageId);
            // No answer (unreachable, or a gateway without the route) is not evidence of loss.
            if ($state === null || $state['state'] === 'queued') {
                continue;
            }

            [$status, $error] = match ($state['state']) {
                'sent' => ['sent', null],
                'failed' => ['failed', $state['error'] ?? 'send_failed'],
                default => ['failed', 'lost_by_gateway'],
            };

            $changed += $this->inAcademy($academyId, fn () => $this->applyStatus($messageId, $status, $error, $now));
        }

        return $changed;
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    /** Where a ledger row goes: its group, or the number of a private lesson reminder. */
    private function targetKey(?string $groupId, ?string $phone): string
    {
        return $groupId ?? 'phone:'.$phone;
    }

    /** @param array{channel: string, live: bool}|null $reminders */
    private function privateOn(?array $reminders): bool
    {
        return $reminders !== null && $reminders['live'] && LessonGroupReminders::usesPrivate($reminders);
    }

    /**
     * Linked, active groups keyed by id, with their JSON columns decoded.
     *
     * @return array<string, object>
     */
    public function activeGroups(string $academyId): array
    {
        $groups = [];
        foreach (DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('is_active', true)->get() as $g) {
            $g->id = (string) $g->id;
            $g->events = GroupAlertCatalog::decodeEvents($g->events);
            $g->settings = GroupAlertCatalog::decodeSettings($g->settings);
            $since = is_string($g->event_since) ? json_decode($g->event_since, true) : $g->event_since;
            $g->event_since = is_array($since) ? $since : [];
            $groups[$g->id] = $g;
        }

        return $groups;
    }

    /** The instant this alert type was switched on for the group — nothing before it is reported. */
    private function floorFor(object $group, string $type): CarbonImmutable
    {
        $since = $group->event_since[$type] ?? null;

        return is_string($since) && $since !== ''
            ? CarbonImmutable::parse($since)
            : CarbonImmutable::parse($group->created_at);
    }

    private function later(CarbonImmutable $a, CarbonImmutable $b): CarbonImmutable
    {
        return $a->greaterThan($b) ? $a : $b;
    }

    private function markDelivered(\Closure $rows, string $iso): int
    {
        $rows()->whereIn('status', ['QUEUED', 'SENT'])->whereNull('sent_at')->update(['sent_at' => $iso]);

        return $rows()->whereIn('status', ['QUEUED', 'SENT'])
            ->update(['status' => 'DELIVERED', 'delivered_at' => $iso, 'error' => null, 'updated_at' => $iso]);
    }

    private function timezone(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
    }

    /** @return list<string> */
    private function academyIds(?string $onlyAcademyId): array
    {
        if ($onlyAcademyId !== null) {
            return [$onlyAcademyId];
        }

        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            return DB::table('academies')
                ->whereIn('status', ['ACTIVE', 'TRIAL'])
                ->pluck('id')
                ->map(fn ($id) => (string) $id)
                ->all();
        } finally {
            TenantContext::clear();
        }
    }

    /**
     * @template T
     *
     * @param  callable():T  $fn
     * @return T
     */
    private function inAcademy(string $academyId, callable $fn): mixed
    {
        return Tenancy::withContext(
            new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []),
            $fn,
        );
    }
}
