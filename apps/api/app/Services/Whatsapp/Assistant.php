<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\SalesAgent;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * مساعد واتساب (opt-in `whatsapp.assistant`): the academy makes ONE WhatsApp group from the panel,
 * owned by its linked number. Into that group, and nowhere else, the number
 *
 *   • posts the day's summary (lessons and trials) at the hours the academy picked, and
 *   • answers what is typed there: a number from the menu or its name ("ملخص اليوم", "تجريبي"…).
 *
 * Fixed words, not a language model: an answer is the data, never a guess. The gateway passes on
 * only what is typed in this one group; anything that is not a request is ignored without a word,
 * so the group can still be talked in.
 *
 * Every message sent is a row in `whatsapp_assistant_messages`: the page's log, the guard that a
 * summary or an answer is never sent twice (`dedupe_key`), and the hourly limit on answers that
 * keeps a busy group from wearing out the number.
 */
final class Assistant
{
    public const CAPABILITY = 'whatsapp.assistant';

    /** Answers a group may get in an hour, whoever asks. */
    public const REPLIES_PER_HOUR = 30;

    /** The same request twice within this many seconds is answered once. */
    private const SAME_REQUEST_SECONDS = 20;

    /** A summary missed at its hour (number off, server down) is still sent this long after. */
    private const DIGEST_WINDOW_MINUTES = 60;

    /** A typed request older than this is history catching up, not somebody waiting. */
    private const INBOUND_MAX_AGE_SECONDS = 300;

    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    /** Errors that mean the gateway never took the message, so trying again cannot send it twice. */
    private const NEVER_LEFT = '/^(not_connected|gateway_unreachable|http_(401|409|429|503))/';

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
        private readonly AssistantReport $report,
    ) {}

    public static function enabledFor(string $academyId): bool
    {
        return in_array(self::CAPABILITY, Entitlement::resolve($academyId)['capabilities'], true);
    }

    // ── the group ────────────────────────────────────────────────────────────

    /**
     * Make the group on WhatsApp, link it, start listening in it and post the menu. Runs inside the
     * caller's tenant context.
     *
     * @param  list<string>  $phones  digits only, country code first
     * @return array{ok: bool, error: ?string}
     */
    public function createGroup(string $academyId, string $name, array $phones, ?string $userId, CarbonImmutable $now): array
    {
        $token = $this->sender->tokenFor($academyId);
        if ($token === null) {
            return ['ok' => false, 'error' => 'not_connected'];
        }

        $made = $this->client->createGroup($token, $name, $phones);
        if (! $made['ok'] || $made['group'] === null) {
            return ['ok' => false, 'error' => (string) $made['error']];
        }

        DB::table('whatsapp_assistants')->updateOrInsert(['academy_id' => $academyId], [
            'group_jid' => $made['group']['id'],
            'group_name' => $made['group']['subject'] !== '' ? $made['group']['subject'] : $name,
            'invite_link' => $made['group']['invite_link'],
            'is_active' => true,
            'created_by' => $userId,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $this->client->watchGroups($token, self::with($academyId, [(string) $made['group']['id']]));

        $this->send($academyId, 'WELCOME', 'menu', [$this->report->menu()], null, [], $now);

        return ['ok' => true, 'error' => null];
    }

    /**
     * Send the day's calendar to one private number instead of a group. Nothing is sent on linking:
     * the first message is the first scheduled one, or "send now". A number only receives — what is
     * typed in a private chat is never read.
     *
     * @param  string  $phone  digits only, country code first
     */
    public function linkNumber(string $academyId, string $phone, ?string $userId, CarbonImmutable $now): void
    {
        DB::table('whatsapp_assistants')->updateOrInsert(['academy_id' => $academyId], [
            'group_jid' => null,
            'group_name' => null,
            'invite_link' => null,
            'recipient_phone' => $phone,
            'is_active' => true,
            'created_by' => $userId,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
        $token = $this->sender->tokenFor($academyId);
        if ($token !== null) {
            $this->client->watchGroups($token, self::with($academyId, []));
        }
    }

    /** Unlink the group: nothing more is sent to it or read in it. The WhatsApp group itself stays. */
    public function unlink(string $academyId): void
    {
        DB::table('whatsapp_assistants')->where('academy_id', $academyId)->delete();
        $token = $this->sender->tokenFor($academyId);
        if ($token !== null) {
            $this->client->watchGroups($token, self::with($academyId, []));
        }
    }

    /** Tell the gateway again which group to listen in (after a pause/resume, or a re-linked number). */
    public function syncListening(string $academyId): bool
    {
        $token = $this->sender->tokenFor($academyId);
        if ($token === null) {
            return false;
        }

        return $this->client->watchGroups($token, self::listens($academyId));
    }

    /**
     * Every group the academy's own number listens in: this assistant's, and the sales assistant's
     * while it talks from the same number. The gateway keeps ONE list per number and each call
     * replaces it, so whoever sets it sends all of it.
     *
     * @return list<string>
     */
    public static function listens(string $academyId): array
    {
        $jid = DB::table('whatsapp_assistants')->where('academy_id', $academyId)->whereNotNull('group_jid')
            ->where('is_active', true)->where('replies_enabled', true)->value('group_jid');

        return self::with($academyId, $jid !== null ? [(string) $jid] : []);
    }

    /**
     * @param  list<string>  $jids
     * @return list<string>
     */
    private static function with(string $academyId, array $jids): array
    {
        return array_values(array_unique([...$jids, ...SalesAgent::ownGroups($academyId)]));
    }

    // ── the day's summary, on the clock ──────────────────────────────────────

    /**
     * One sweep (every minute): each academy whose summary hour has come and has not had it yet.
     *
     * @return array<string, int> academy id → messages sent
     */
    public function runDue(?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $sent = [];
        foreach (DB::select('select app.whatsapp_assistant_academies() as id') as $r) {
            $academyId = (string) $r->id;
            try {
                $n = Tenancy::withContext(
                    new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []),
                    fn (): int => $this->runDueFor($academyId, $now),
                );
                if ($n > 0) {
                    $sent[$academyId] = $n;
                }
            } catch (Throwable $e) {
                // One academy's trouble never stops the others' summaries.
                Log::error('whatsapp assistant sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        return $sent;
    }

    private function runDueFor(string $academyId, CarbonImmutable $now): int
    {
        $row = $this->row($academyId);
        if ($row === null || ! $row->is_active || ! self::enabledFor($academyId)) {
            return 0;
        }

        $tz = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
        $local = $now->setTimezone($tz);
        $sent = 0;
        foreach ($this->times($row) as $time) {
            $slot = $local->setTimeFromTimeString($time.':00');
            if ($local->lessThan($slot) || $local->greaterThanOrEqualTo($slot->addMinutes(self::DIGEST_WINDOW_MINUTES))) {
                continue;
            }
            $sent += $this->sendDigest($academyId, $now, 'DIGEST', 'digest:'.$local->format('Y-m-d').':'.$time)['sent'];
        }

        return $sent;
    }

    /**
     * Post the day's summary now. With a `$dedupeKey` it goes once however often it is asked.
     *
     * @return array{sent: int, error: ?string}
     */
    public function sendDigest(string $academyId, CarbonImmutable $now, string $kind = 'MANUAL', ?string $dedupeKey = null): array
    {
        $row = $this->row($academyId);
        if ($row === null) {
            return ['sent' => 0, 'error' => 'no_group'];
        }
        // Both parts switched off still says something when a person presses "send now".
        $lessons = (bool) $row->digest_lessons || ! $row->digest_trials;

        return $this->send($academyId, $kind, 'summary', $this->report->summary($academyId, $now, $lessons, (bool) $row->digest_trials, (bool) ($row->digest_show_status ?? true), (bool) ($row->digest_compact ?? false)), $dedupeKey, [], $now);
    }

    // ── requests typed in the group ──────────────────────────────────────────

    /**
     * A text typed in a watched group (the gateway's `message.inbound`). Runs inside the academy's
     * tenant context. Answers only a known request, only in the assistant's own group.
     *
     * @param  array<string, mixed>  $data
     */
    public function handleInbound(string $academyId, array $data, ?CarbonImmutable $now = null): int
    {
        $now ??= CarbonImmutable::now();
        $row = $this->row($academyId);
        $msgId = trim((string) ($data['msgId'] ?? ''));
        if ($row === null || $row->group_jid === null || ! $row->is_active || ! $row->replies_enabled || $msgId === '' || (string) ($data['group'] ?? '') !== (string) $row->group_jid) {
            return 0;
        }

        $sentAt = isset($data['sentAt']) ? CarbonImmutable::parse((string) $data['sentAt']) : $now;
        if ($sentAt->diffInSeconds($now, true) > self::INBOUND_MAX_AGE_SECONDS) {
            return 0;
        }

        $command = self::command((string) ($data['text'] ?? ''));
        if ($command === null || ! self::enabledFor($academyId)) {
            return 0;
        }

        $recent = DB::table('whatsapp_assistant_messages')
            ->where('academy_id', $academyId)->where('kind', 'REPLY')->whereNotNull('dedupe_key') // one per request, however many messages it took
            ->where('created_at', '>=', $now->subHour()->format('Y-m-d H:i:s.uP'));
        if ((clone $recent)->count() >= self::REPLIES_PER_HOUR) {
            return 0;
        }
        if ((clone $recent)->where('command', $command)->where('created_at', '>=', $now->subSeconds(self::SAME_REQUEST_SECONDS)->format('Y-m-d H:i:s.uP'))->exists()) {
            return 0;
        }

        $messages = match ($command) {
            'summary' => $this->report->summary($academyId, $now, withStatus: (bool) ($row->digest_show_status ?? true), compact: (bool) ($row->digest_compact ?? false)),
            'trials' => $this->report->trialsToday($academyId, $now),
            'statuses' => $this->report->lessonStatuses($academyId, $now),
            'unmarked' => $this->report->unmarked($academyId, $now),
            default => [$this->report->menu()],
        };

        return $this->send($academyId, 'REPLY', $command, $messages, 'in:'.$msgId, [
            'phone' => isset($data['from']) && $data['from'] !== '' ? (string) $data['from'] : null,
            'name' => isset($data['name']) && $data['name'] !== '' ? mb_substr((string) $data['name'], 0, 80) : null,
        ], $now)['sent'];
    }

    /**
     * Which request a typed text is, or null when it is just talk. A digit counts only alone; a
     * name counts inside a short sentence ("ابعتلي ملخص حصص اليوم").
     */
    public static function command(string $text): ?string
    {
        $t = mb_strtolower(trim($text));
        $t = str_replace(['أ', 'إ', 'آ', 'ة', 'ى'], ['ا', 'ا', 'ا', 'ه', 'ي'], $t);
        $t = (string) preg_replace('/[\x{064B}-\x{0652}\x{0640}]/u', '', $t); // tashkeel + tatweel
        $t = strtr($t, ['٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4']);
        $t = trim((string) preg_replace('/[\s\.\!،,:؛]+/u', ' ', $t));
        if ($t === '' || mb_strlen($t) > 60) {
            return null;
        }

        $exact = ['0' => 'menu', '?' => 'menu', '؟' => 'menu', '1' => 'summary', '2' => 'trials', '3' => 'statuses', '4' => 'unmarked'];
        if (isset($exact[$t])) {
            return $exact[$t];
        }

        $has = fn (string ...$words): bool => collect($words)->contains(fn (string $w): bool => str_contains($t, $w));

        return match (true) {
            $has('قائمه', 'القائمه', 'مساعده', 'menu', 'help') => 'menu',
            $has('لم تسجل', 'غير مسجل', 'ما اتسجل', 'معلق', 'unmarked') => 'unmarked',
            $has('تجريب', 'trial') => 'trials',
            $has('حاله', 'status') => 'statuses',
            $has('ملخص', 'جدول', 'حصص اليوم', 'summary', 'schedule') => 'summary',
            default => null,
        };
    }

    // ── sending ──────────────────────────────────────────────────────────────

    /**
     * Send these messages to the academy's group (or its one number) and log each. With a `$dedupeKey` the first one is
     * claimed before it goes, so a second run with the same key sends nothing.
     *
     * @param  list<string>  $messages
     * @param  array{phone?: ?string, name?: ?string}  $askedBy
     * @return array{sent: int, error: ?string}
     */
    private function send(string $academyId, string $kind, string $command, array $messages, ?string $dedupeKey, array $askedBy, CarbonImmutable $now): array
    {
        $row = $this->row($academyId);
        if ($row === null || $messages === []) {
            return ['sent' => 0, 'error' => 'no_group'];
        }

        $base = [
            'academy_id' => $academyId,
            'kind' => $kind,
            'command' => $command,
            'asked_by_phone' => $askedBy['phone'] ?? null,
            'asked_by_name' => $askedBy['name'] ?? null,
            'created_at' => $now->format('Y-m-d H:i:s.uP'),
        ];

        if ($dedupeKey !== null) {
            $claimed = DB::table('whatsapp_assistant_messages')->insertOrIgnore($base + [
                'dedupe_key' => $dedupeKey, 'body' => $messages[0], 'status' => 'CLAIMED',
            ]);
            if ($claimed === 0) {
                return ['sent' => 0, 'error' => 'duplicate'];
            }
        }
        $claim = fn () => DB::table('whatsapp_assistant_messages')->where('academy_id', $academyId)->where('dedupe_key', $dedupeKey);

        $token = $this->sender->tokenFor($academyId);
        $sent = 0;
        $error = null;
        foreach ($messages as $i => $body) {
            $res = $token === null
                ? ['ok' => false, 'message_id' => null, 'error' => 'not_connected']
                : $this->client->sendMessage($token, $row->group_jid !== null ? (string) $row->group_jid : '+'.$row->recipient_phone, $body);
            $outcome = [
                'status' => $res['ok'] ? 'SENT' : 'FAILED',
                'error' => $res['ok'] ? null : (string) $res['error'],
                'provider_message_id' => $res['message_id'],
            ];

            if ($i === 0 && $dedupeKey !== null) {
                // A summary the gateway never took is let go, so the next sweep tries it again
                // while its hour lasts. An answer is not: a late answer helps nobody.
                if (! $res['ok'] && $kind === 'DIGEST' && preg_match(self::NEVER_LEFT, (string) $res['error']) === 1) {
                    $claim()->delete();
                } else {
                    $claim()->update($outcome);
                }
            } else {
                DB::table('whatsapp_assistant_messages')->insert($base + ['body' => $body] + $outcome);
            }

            if (! $res['ok']) {
                $error = (string) $res['error'];
                break; // the rest of a list means nothing without its start
            }
            $sent++;
        }

        return ['sent' => $sent, 'error' => $error];
    }

    public function row(string $academyId): ?object
    {
        return DB::table('whatsapp_assistants')->where('academy_id', $academyId)->first();
    }

    /** @return list<string> the summary hours, "HH:MM", in order */
    public function times(object $row): array
    {
        $times = array_values(array_filter(
            array_map('strval', (array) json_decode((string) $row->digest_times, true)),
            fn (string $t): bool => preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $t) === 1,
        ));
        sort($times);

        return array_values(array_unique($times));
    }
}
