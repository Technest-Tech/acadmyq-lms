<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Services\Whatsapp\ChatLookups;
use App\Services\Whatsapp\Desks;
use App\Support\AuthContext;
use App\Support\Entitlement;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

/**
 * What the assistant can look up, each one a page of the panel read through {@see InternalApi};
 * and, for the owner of an academy with the WhatsApp desks, what was written on its read-only
 * numbers ({@see ChatLookups}).
 *
 * All of it is READ ONLY: there is no look-up here that changes anything. A person is offered only
 * the look-ups their capabilities reach (`needs`) in an academy that holds the feature (`feature`),
 * and the page's own controller still has the last word on every call.
 *
 * What goes to the model is a short list of named fields per row, never the endpoint's whole
 * answer: no phone numbers, no payment or portal links, no internal ids beyond the ones a follow-up
 * look-up needs. Money is in whole units of its currency ("1540.00"), dates and hours on the
 * academy's clock.
 */
final class AssistantTools
{
    private const DATE = '/^\d{4}-\d{2}-\d{2}$/';

    private const MONTH = '/^\d{4}-(0[1-9]|1[0-2])$/';

    private const MAX_DAYS = 31;

    public function __construct(private readonly InternalApi $api) {}

    /**
     * The look-ups this person may use, as Claude tool definitions.
     *
     * @return list<array{name: string, description: string, inputSchema: array<string, mixed>}>
     */
    public function definitions(AuthContext $ctx): array
    {
        $out = [];
        foreach (self::catalog() as $tool) {
            if (! self::offered($tool, $ctx)) {
                continue;
            }
            $out[] = ['name' => $tool['name'], 'description' => $tool['description'], 'inputSchema' => $tool['inputSchema']];
        }

        return $out;
    }

    /**
     * Run one look-up. Never throws: a refusal or a failure is an answer the model can read.
     *
     * @param  array<string, mixed>  $input
     * @return array{ok: bool, content: string}
     */
    public function run(string $name, array $input, AuthContext $ctx): array
    {
        $tool = collect(self::catalog())->firstWhere('name', $name);
        if ($tool === null || ! self::offered($tool, $ctx)) {
            return self::fail('not_allowed', 'The person asking is not allowed to see this.');
        }

        try {
            $result = $this->{$tool['method']}($input, (string) $ctx->academyId);
        } catch (Throwable $e) {
            report($e);

            return self::fail('failed', 'This look-up failed. Say you could not read it; do not guess.');
        }

        if (isset($result['__error'])) {
            return self::fail($result['__error'], $result['message']);
        }

        return ['ok' => true, 'content' => (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)];
    }

    /**
     * A look-up is offered to a person who holds ANY of its `needs`, in an academy that has its feature.
     *
     * @param  array{name: string, needs: string, feature: ?string}  $tool
     */
    private static function offered(array $tool, AuthContext $ctx): bool
    {
        // WhatsApp is the owner's alone, whatever a role was given: a capability does not open it.
        if (in_array($tool['name'], ChatLookups::NAMES, true)) {
            return ChatLookups::offered($ctx);
        }
        $holds = collect(explode('|', $tool['needs']))->contains(fn (string $code): bool => $ctx->can($code));

        return $holds && ($tool['feature'] === null || Entitlement::check($ctx, $tool['feature']));
    }

    /** @return list<array{name: string, method: string, needs: string, feature: ?string, description: string, inputSchema: array<string, mixed>}> */
    private static function catalog(): array
    {
        $object = fn (array $properties = [], array $required = []): array => [
            'type' => 'object',
            'properties' => $properties === [] ? new \stdClass : $properties,
            'required' => $required,
            'additionalProperties' => false,
        ];
        $date = fn (string $what): array => ['type' => 'string', 'description' => $what.' (YYYY-MM-DD, on the academy\'s calendar)'];
        $month = ['type' => 'string', 'description' => 'A month as YYYY-MM. Leave out for the current month.'];
        $desk = ['type' => 'string', 'enum' => Desks::DESKS, 'description' => 'Only this desk\'s numbers: SALES (new customers), SUPERVISION (families, teachers, lessons) or PAYMENTS. Leave out for all three.'];

        return [
            [
                'name' => 'lessons', 'method' => 'lessons', 'needs' => 'session.read', 'feature' => null,
                'description' => 'The lessons on a day or between two days (at most 31 days): private lessons, group lessons and trial lessons, each with its hour, student or group, teacher and outcome (SCHEDULED = not marked yet). Use it for "today\'s lessons", "tomorrow", "how many were cancelled this week". For one student\'s or one teacher\'s lessons pass their id, so the list is not cut short.',
                'inputSchema' => $object([
                    'from' => $date('First day'),
                    'to' => $date('Last day; leave out for one day'),
                    'student_id' => ['type' => 'string', 'description' => 'Only this student\'s lessons (an id from the students look-up)'],
                    'teacher_id' => ['type' => 'string', 'description' => 'Only this teacher\'s lessons (an id from the teachers look-up)'],
                ], ['from']),
            ],
            [
                'name' => 'unmarked_lessons', 'method' => 'unmarkedLessons', 'needs' => 'session.read', 'feature' => null,
                'description' => 'Lessons whose time has passed and still have no outcome recorded (the overdue list).',
                'inputSchema' => $object(),
            ],
            [
                'name' => 'bills', 'method' => 'bills', 'needs' => 'invoice.read', 'feature' => 'invoicing',
                'description' => 'The academy\'s bills, one row per bill: who pays, the children it is for, its month, total, paid and what remains. Use status "unpaid" for who still owes money. `search` matches a parent\'s or a child\'s name.',
                'inputSchema' => $object([
                    'status' => ['type' => 'string', 'enum' => ['unpaid', 'paid', 'all'], 'description' => 'Default: unpaid'],
                    'search' => ['type' => 'string', 'description' => 'Part of a parent\'s or a child\'s name'],
                    'month' => $month,
                ]),
            ],
            [
                'name' => 'bills_summary', 'method' => 'billsSummary', 'needs' => 'invoice.read', 'feature' => 'invoicing',
                'description' => 'Totals of the bills per currency: billed, collected and still owed, with how many bills are paid or still owing. Give a month for that month only; leave it out for all time.',
                'inputSchema' => $object(['month' => ['type' => 'string', 'description' => 'A month as YYYY-MM. Leave out for all bills ever.']]),
            ],
            [
                'name' => 'students', 'method' => 'students', 'needs' => 'student.read', 'feature' => null,
                'description' => 'Find students: by part of a name (the student\'s or the parent\'s), by status, or by teacher. Returns each student\'s id, status, parent, teachers and plan, and the total count that matches.',
                'inputSchema' => $object([
                    'search' => ['type' => 'string'],
                    'status' => ['type' => 'string', 'enum' => ['TRIAL', 'TRIAL_BOOKED', 'REGULAR', 'GRADUATED', 'WITHDRAWN']],
                    'teacher_id' => ['type' => 'string', 'description' => 'A teacher\'s id, from the teachers look-up'],
                ]),
            ],
            [
                'name' => 'student_file', 'method' => 'studentFile', 'needs' => 'student.read', 'feature' => null,
                'description' => 'One student\'s file: status, parent, subscription and price, teachers and subjects, office notes. Needs the student\'s id from the students look-up.',
                'inputSchema' => $object(['student_id' => ['type' => 'string']], ['student_id']),
            ],
            [
                'name' => 'teachers', 'method' => 'teachers', 'needs' => 'teacher.read', 'feature' => null,
                'description' => 'The academy\'s teachers: id, name, subject and whether they are active.',
                'inputSchema' => $object(),
            ],
            [
                'name' => 'teacher_performance', 'method' => 'teacherPerformance', 'needs' => 'teacher_quality.insights|teacher_quality.read', 'feature' => 'teacher_quality',
                'description' => 'A month of every teacher\'s work: lessons taught, student absences, cancellations by the teacher and by the student, lessons left unmarked, reports on time, late and missing, and the overall score. Use it to compare teachers.',
                'inputSchema' => $object(['month' => $month]),
            ],
            [
                'name' => 'trials', 'method' => 'trials', 'needs' => 'trial.read', 'feature' => 'trials',
                'description' => 'Trial lessons: the trials of one day (name, hour, teacher, outcome) and the running totals (booked, completed, no-show, converted to students, conversion rate).',
                'inputSchema' => $object(['date' => $date('The day; leave out for today')]),
            ],
            [
                'name' => 'packages_summary', 'method' => 'packagesSummary', 'needs' => 'package.read', 'feature' => 'packages',
                'description' => 'Lesson packages at a glance: how many are running, finished, nearly used up or out of hours, and how many are waiting for payment with the amounts.',
                'inputSchema' => $object(),
            ],
            [
                'name' => 'salaries', 'method' => 'salaries', 'needs' => 'payout.read', 'feature' => 'payroll',
                'description' => 'Teachers\' salary statements of a month: each teacher\'s total, whether the statement is still open or sealed, and whether it was transferred.',
                'inputSchema' => $object(['month' => $month]),
            ],
            [
                'name' => 'whatsapp_replies', 'method' => 'whatsappReplies', 'needs' => 'settings.manage', 'feature' => Desks::CAPABILITY,
                'description' => 'Who was answered late on WhatsApp on one day, and who is still waiting: each person or group, on whose number, when they wrote, how long they waited and the first words; plus each number\'s counts (how many wrote, how many were answered, average and slowest). Use it for "who was late today", "who has not been answered", "how fast does the team answer".',
                'inputSchema' => $object(['day' => $date('The day; leave out for today'), 'desk' => $desk]),
            ],
            [
                'name' => 'whatsapp_conversations', 'method' => 'whatsappConversations', 'needs' => 'settings.manage', 'feature' => Desks::CAPABILITY,
                'description' => 'Find WhatsApp conversations, private chats and groups, on the academy\'s read numbers. `name` matches the contact, a parent, a STUDENT (it finds the parent\'s chat), a teacher or a group, or the last digits of a phone number; `words` matches what was written. Returns each conversation\'s id for whatsapp_messages, whose number it is on, when it was last active and whether somebody there is waiting. The latest first.',
                'inputSchema' => $object([
                    'name' => ['type' => 'string', 'description' => 'Part of a name, or at least four digits of a number'],
                    'words' => ['type' => 'string', 'description' => 'Words written in the conversation'],
                    'desk' => $desk, 'day' => $date('Only conversations with something written on this day'),
                ]),
            ],
            [
                'name' => 'whatsapp_messages', 'method' => 'whatsappMessages', 'needs' => 'settings.manage', 'feature' => Desks::CAPABILITY,
                'description' => 'What was written in ONE WhatsApp conversation, oldest first, with who wrote each message ("US" is the academy\'s own number). Needs an id from whatsapp_conversations or whatsapp_replies. Without days it gives the latest messages.',
                'inputSchema' => $object([
                    'conversation_id' => ['type' => 'string'],
                    'from' => $date('First day; leave out for the latest messages'),
                    'to' => $date('Last day; leave out for one day'),
                ], ['conversation_id']),
            ],
            [
                'name' => 'whatsapp_notes', 'method' => 'whatsappNotes', 'needs' => 'settings.manage', 'feature' => Desks::CAPABILITY,
                'description' => 'The notes the daily review of the WhatsApp conversations wrote for the owner: somebody left without an answer, a promise nobody kept, WhatsApp saying one thing and the system another, a complaint. Without a day it gives every note still open.',
                'inputSchema' => $object(['day' => $date('One day\'s notes; leave out for all that are open'), 'desk' => $desk]),
            ],
        ];
    }

    // ── the look-ups ─────────────────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function lessons(array $in, string $academyId): array
    {
        $from = (string) ($in['from'] ?? '');
        $to = (string) ($in['to'] ?? $from);
        if (preg_match(self::DATE, $from) !== 1 || preg_match(self::DATE, $to) !== 1 || $to < $from) {
            return self::bad('Give `from` (and `to`, if any) as YYYY-MM-DD, with `to` not before `from`.');
        }
        if (CarbonImmutable::parse($from)->diffInDays(CarbonImmutable::parse($to)) >= self::MAX_DAYS) {
            return self::bad('At most '.self::MAX_DAYS.' days at a time. Ask for a shorter stretch.');
        }

        $query = ['from' => $from, 'to' => $to];
        foreach (['student_id' => 'studentId', 'teacher_id' => 'teacherId'] as $key => $param) {
            if (isset($in[$key])) {
                if (! Str::isUuid((string) $in[$key])) {
                    return self::bad("`{$key}` must be an id from a look-up.");
                }
                $query[$param] = (string) $in[$key];
            }
        }

        $res = $this->api->get('/calendar', $query);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $tz = $this->timezone($academyId);
        $data = (array) $res['data'];

        $rows = [];
        foreach ((array) ($data['sessions'] ?? []) as $s) {
            $rows[] = self::when($s['scheduled_at_utc'] ?? null, $tz) + [
                'kind' => 'private', 'minutes' => $s['duration_minutes'] ?? null,
                'student' => $s['student_name'] ?? null, 'teacher' => $s['teacher_name'] ?? null,
                'status' => $s['status'] ?? null,
            ];
        }
        foreach ((array) ($data['group_lessons'] ?? []) as $g) {
            $rows[] = self::when($g['scheduled_at_utc'] ?? null, $tz) + [
                'kind' => 'group', 'minutes' => $g['duration_minutes'] ?? null,
                'group' => $g['group_name'] ?? null, 'students_in_group' => $g['member_count'] ?? null,
                'teacher' => $g['teacher_name'] ?? null, 'status' => $g['status'] ?? null,
            ];
        }
        foreach ((array) ($data['trials'] ?? []) as $t) {
            $rows[] = self::when($t['scheduled_at_utc'] ?? null, $tz) + [
                'kind' => 'trial', 'minutes' => $t['duration_minutes'] ?? null,
                'student' => $t['display_name'] ?? null, 'teacher' => $t['teacher_name'] ?? null,
                'status' => $t['status'] ?? null,
            ];
        }
        usort($rows, fn (array $a, array $b): int => [$a['date'], $a['time']] <=> [$b['date'], $b['time']]);

        $counts = [];
        foreach ($rows as $r) {
            $key = $r['kind'].' '.$r['status'];
            $counts[$key] = ($counts[$key] ?? 0) + 1;
        }

        return ['from' => $from, 'to' => $to, 'total' => count($rows), 'count_by_kind_and_status' => $counts] + self::capped($rows);
    }

    /** @param array<string, mixed> $in */
    private function unmarkedLessons(array $in, string $academyId): array
    {
        $res = $this->api->get('/sessions/overdue');
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $tz = $this->timezone($academyId);
        $data = (array) $res['data'];
        $rows = array_map(fn (array $s): array => self::when($s['scheduled_at_utc'] ?? null, $tz) + [
            'minutes' => $s['duration_minutes'] ?? null,
            'student' => $s['student_name'] ?? null,
            'teacher' => $s['teacher_name'] ?? null,
        ], (array) ($data['sessions'] ?? []));

        return [
            'total' => (int) ($data['count'] ?? count($rows)),
            'counted_as_unmarked_after_hours' => $data['grace_hours'] ?? null,
        ] + self::capped($rows);
    }

    /** @param array<string, mixed> $in */
    private function bills(array $in, string $academyId): array
    {
        $status = (string) ($in['status'] ?? 'unpaid');
        $query = ['pageSize' => 100];
        if (trim((string) ($in['search'] ?? '')) !== '') {
            $query['search'] = Str::limit(trim((string) $in['search']), 80, '');
        }
        $filter = [];
        if (isset($in['month'])) {
            if (preg_match(self::MONTH, (string) $in['month']) !== 1) {
                return self::bad('Give `month` as YYYY-MM.');
            }
            [$y, $m] = explode('-', (string) $in['month']);
            $filter += ['period_year' => (int) $y, 'period_month' => (int) $m];
        }

        $statuses = match ($status) {
            'unpaid' => ['OPEN', 'CLOSED', 'PARTIALLY_PAID'],
            'paid' => ['PAID'],
            default => [null],
        };

        $rows = [];
        $matching = 0;
        $partial = false;
        foreach ($statuses as $one) {
            $res = $this->api->get('/invoices', $query + ['filter' => $filter + ($one !== null ? ['status' => $one] : [])]);
            if ($res['status'] !== 200) {
                return self::refused($res);
            }
            $page = (array) ($res['data']['rows'] ?? []);
            $partial = $partial || (int) ($res['data']['total'] ?? 0) > count($page);
            foreach ($page as $b) {
                $remaining = (int) ($b['total_minor'] ?? 0) - (int) ($b['amount_paid_minor'] ?? 0);
                if ($status === 'unpaid' && $remaining <= 0) {
                    continue; // a month's bill with nothing on it yet owes nothing
                }
                $matching++;
                $rows[] = [
                    'payer' => $b['guardian_name'] ?? $b['payer_name'] ?? null,
                    'children' => $b['children'] ?? [],
                    'month' => sprintf('%04d-%02d', (int) ($b['period_year'] ?? 0), (int) ($b['period_month'] ?? 0)),
                    'status' => $b['status'] ?? null,
                    'total' => self::money($b['total_minor'] ?? 0),
                    'paid' => self::money($b['amount_paid_minor'] ?? 0),
                    'remaining' => self::money($remaining),
                    'currency' => $b['currency'] ?? null,
                    'pay_by' => $b['due_on'] ?? null,
                    'overdue_needs_follow_up' => (bool) ($b['needs_follow_up'] ?? false),
                ];
            }
        }
        if ($status !== 'all') {
            usort($rows, fn (array $a, array $b): int => (float) $b['remaining'] <=> (float) $a['remaining']);
        }

        $out = ['status' => $status, 'total' => $matching] + self::capped($rows);
        if ($partial) {
            $out['note'] = ($out['note'] ?? '').' The list was longer than one page: the totals in bills_summary are the reliable ones.';
        }

        return $out;
    }

    /** @param array<string, mixed> $in */
    private function billsSummary(array $in, string $academyId): array
    {
        $query = [];
        if (isset($in['month'])) {
            if (preg_match(self::MONTH, (string) $in['month']) !== 1) {
                return self::bad('Give `month` as YYYY-MM.');
            }
            [$y, $m] = explode('-', (string) $in['month']);
            $query = ['period_year' => (int) $y, 'period_month' => (int) $m];
        }
        $res = $this->api->get('/invoices/summary', $query);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $counts = (array) ($res['data']['counts'] ?? []);

        return [
            'month' => $in['month'] ?? 'all time',
            'bills' => [
                'all' => $counts['all'] ?? 0,
                'paid_in_full' => $counts['PAID'] ?? 0,
                'partly_paid' => $counts['PARTIALLY_PAID'] ?? 0,
                'still_owing_money' => $counts['owing'] ?? 0,
            ],
            'money_per_currency' => array_map(fn (array $c): array => [
                'currency' => $c['currency'] ?? null,
                'billed' => self::money($c['billed_minor'] ?? 0),
                'collected' => self::money($c['collected_minor'] ?? 0),
                // As the dashboard says it: bills under a typed name, tied to no student, are apart.
                'still_owed_by_students' => self::money(($c['due_minor'] ?? 0) - ($c['due_unregistered_minor'] ?? 0)),
                'still_owed_on_bills_under_a_typed_name' => self::money($c['due_unregistered_minor'] ?? 0),
            ], (array) ($res['data']['money'] ?? [])),
            'note' => 'Never add amounts of different currencies together.',
        ];
    }

    /** @param array<string, mixed> $in */
    private function students(array $in, string $academyId): array
    {
        $query = ['pageSize' => (int) config('ai.assistant.max_rows', 60)];
        if (trim((string) ($in['search'] ?? '')) !== '') {
            $query['search'] = Str::limit(trim((string) $in['search']), 80, '');
        }
        $filter = [];
        if (isset($in['status'])) {
            $filter['student_status'] = (string) $in['status'];
        }
        if (isset($in['teacher_id'])) {
            if (! Str::isUuid((string) $in['teacher_id'])) {
                return self::bad('`teacher_id` must be an id from the teachers look-up.');
            }
            $filter['teacher_id'] = (string) $in['teacher_id'];
        }
        if ($filter !== []) {
            $query['filter'] = $filter;
        }

        $res = $this->api->get('/students', $query);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $rows = array_map(function (array $s): array {
            $row = [
                'id' => $s['id'] ?? null,
                'name' => $s['full_name'] ?? null,
                'status' => $s['status'] ?? null,
                'parent' => ($s['is_self_guardian'] ?? false) ? null : ($s['guardian_name'] ?? null),
                'teachers' => array_values(array_filter(array_map(
                    fn (array $t): string => trim(($t['teacher_name'] ?? '').(($t['course'] ?? '') !== '' ? ' ('.$t['course'].')' : '')),
                    (array) ($s['teachers'] ?? []),
                ))),
                'plan' => $s['plan_label'] ?? null,
                'subscription' => $s['subscription_status'] ?? null,
                'started' => $s['start_date'] ?? null,
            ];
            if (($s['price_minor'] ?? null) !== null) { // null = the person may not see prices
                $row['price'] = self::price($s['price_minor'], $s['price_currency'] ?? null, $s['price_basis'] ?? null);
            }

            return $row;
        }, (array) ($res['data']['rows'] ?? []));

        return ['total' => (int) ($res['data']['total'] ?? count($rows))] + self::capped($rows);
    }

    /** @param array<string, mixed> $in */
    private function studentFile(array $in, string $academyId): array
    {
        $id = (string) ($in['student_id'] ?? '');
        if (! Str::isUuid($id)) {
            return self::bad('`student_id` must be an id from the students look-up.');
        }
        $res = $this->api->get('/students/'.$id);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $d = (array) $res['data'];
        $s = (array) ($d['student'] ?? []);
        $g = (array) ($d['guardian'] ?? []);
        $sub = (array) ($d['subscription'] ?? []);

        $out = [
            'name' => $s['full_name'] ?? null,
            'status' => $s['status'] ?? null,
            'country' => $s['country'] ?? null,
            'joined' => isset($s['created_at']) ? substr((string) $s['created_at'], 0, 10) : null,
            'returns_on' => $s['resume_on'] ?? null,
            'office_notes' => $s['notes'] ?? null,
            'parent' => ($s['is_self_guardian'] ?? false) ? null : ($g['full_name'] ?? null),
            'family_paused' => ($g['suspended_at'] ?? null) !== null,
            'teachers' => array_map(fn (array $t): array => ['teacher' => $t['teacher_name'] ?? null, 'subject' => $t['course'] ?? null], (array) ($d['teachers'] ?? [])),
        ];
        if ($sub !== []) {
            $out['subscription'] = array_filter([
                'plan' => $sub['plan_label'] ?? null,
                'status' => $sub['status'] ?? null,
                'started' => $sub['start_date'] ?? null,
                'lessons_per_month' => $sub['sessions_per_month'] ?? null,
                'lesson_minutes' => $sub['lesson_minutes'] ?? null,
                'price' => ($sub['price_minor'] ?? null) !== null
                    ? self::price($sub['price_minor'], $sub['currency'] ?? null, $sub['price_basis'] ?? null)
                    : null,
            ], fn ($v): bool => $v !== null);
        }

        return $out;
    }

    /** @param array<string, mixed> $in */
    private function teachers(array $in, string $academyId): array
    {
        $res = $this->api->get('/teachers', ['pageSize' => 100]);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $rows = array_map(fn (array $t): array => [
            'id' => $t['id'] ?? null,
            'name' => $t['full_name'] ?? null,
            'subject' => $t['specialization'] ?? null,
            'active' => (bool) ($t['is_active'] ?? true),
        ], (array) ($res['data']['rows'] ?? []));

        return ['total' => (int) ($res['data']['total'] ?? count($rows))] + self::capped($rows, 100);
    }

    /** @param array<string, mixed> $in */
    private function teacherPerformance(array $in, string $academyId): array
    {
        $query = [];
        if (isset($in['month'])) {
            if (preg_match(self::MONTH, (string) $in['month']) !== 1) {
                return self::bad('Give `month` as YYYY-MM.');
            }
            $query['month'] = (string) $in['month'];
        }
        $res = $this->api->get('/teacher-performance', $query);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $d = (array) $res['data'];
        $rows = array_map(fn (array $t): array => [
            'teacher' => $t['name'] ?? null,
            'active' => (bool) ($t['is_active'] ?? true),
            'score_of_100' => $t['total'] ?? null,
            'lessons' => [
                'all' => $t['lessons']['total'] ?? 0,
                'taught' => $t['lessons']['taught'] ?? 0,
                'student_absent' => $t['lessons']['student_absent'] ?? 0,
                'cancelled_by_teacher' => $t['lessons']['teacher_cancelled'] ?? 0,
                'cancelled_by_student' => $t['lessons']['student_cancelled'] ?? 0,
                'unmarked' => $t['lessons']['unmarked'] ?? 0,
                'trials' => $t['lessons']['trials'] ?? 0,
            ],
            'reports' => [
                'due' => $t['reports']['due'] ?? 0,
                'on_time' => $t['reports']['on_time'] ?? 0,
                'late' => $t['reports']['late'] ?? 0,
                'missing' => $t['reports']['missing'] ?? 0,
            ],
        ], (array) ($d['teachers'] ?? []));

        return ['month' => $d['month'] ?? null, 'average_score' => $d['summary']['average'] ?? null] + self::capped($rows, 100);
    }

    /** @param array<string, mixed> $in */
    private function trials(array $in, string $academyId): array
    {
        $query = [];
        if (isset($in['date'])) {
            if (preg_match(self::DATE, (string) $in['date']) !== 1) {
                return self::bad('Give `date` as YYYY-MM-DD.');
            }
            $query['date'] = (string) $in['date'];
        }
        $agenda = $this->api->get('/trials/agenda', $query);
        if ($agenda['status'] !== 200) {
            return self::refused($agenda);
        }
        $summary = $this->api->get('/trials/summary');
        $tz = $this->timezone($academyId);
        $d = (array) $agenda['data'];
        $rows = array_map(fn (array $t): array => self::when($t['scheduled_at_utc'] ?? null, $tz) + [
            'name' => $t['display_name'] ?? null,
            'teacher' => $t['teacher_name'] ?? null,
            'minutes' => $t['duration_minutes'] ?? null,
            'status' => $t['status'] ?? null,
            'waiting_for_a_decision' => (bool) ($t['needs_decision'] ?? false),
            'notes' => $t['outcome_notes'] ?? null,
        ], (array) ($d['trials'] ?? []));

        $out = ['date' => $d['date'] ?? null, 'waiting_for_a_decision' => $d['needs_decision_count'] ?? 0] + self::capped($rows);
        if ($summary['status'] === 200) {
            $s = (array) $summary['data'];
            $out['all_time'] = [
                'booked' => $s['total'] ?? 0, 'upcoming' => $s['upcoming'] ?? 0, 'completed' => $s['completed'] ?? 0,
                'no_show' => $s['no_show'] ?? 0, 'cancelled' => $s['cancelled'] ?? 0,
                'became_students' => $s['converted'] ?? 0, 'conversion_rate_percent' => $s['conversion_rate'] ?? null,
            ];
        }

        return $out;
    }

    /** @param array<string, mixed> $in */
    private function packagesSummary(array $in, string $academyId): array
    {
        $res = $this->api->get('/packages/summary');
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $d = (array) $res['data'];

        return [
            'running' => $d['active'] ?? 0,
            'finished' => $d['completed'] ?? 0,
            'nearly_used_up' => $d['lowBalance'] ?? 0,
            'out_of_hours' => $d['outOfHours'] ?? 0,
            'waiting_for_payment' => $d['due'] ?? 0,
            'waiting_for_payment_amounts' => array_map(fn (array $a): array => [
                'currency' => $a['currency'] ?? null, 'amount' => self::money($a['amount_minor'] ?? 0),
            ], (array) ($d['dueAmounts'] ?? [])),
        ];
    }

    /** @param array<string, mixed> $in */
    private function salaries(array $in, string $academyId): array
    {
        $month = (string) ($in['month'] ?? CarbonImmutable::now($this->timezone($academyId))->format('Y-m'));
        if (preg_match(self::MONTH, $month) !== 1) {
            return self::bad('Give `month` as YYYY-MM.');
        }
        [$y, $m] = explode('-', $month);
        $res = $this->api->get('/payouts', ['pageSize' => 100, 'filter' => ['period_year' => (int) $y, 'period_month' => (int) $m]]);
        if ($res['status'] !== 200) {
            return self::refused($res);
        }
        $rows = array_map(fn (array $p): array => [
            'teacher' => $p['teacher_name'] ?? null,
            'total' => self::money($p['total_minor'] ?? 0),
            'currency' => $p['currency'] ?? null,
            'statement' => ($p['status'] ?? '') === 'FINALIZED' ? 'sealed' : 'still open (the month is not closed)',
            'transferred' => ($p['transferred_at'] ?? null) !== null,
            'paid_out' => self::money($p['paid_out_minor'] ?? 0),
        ], (array) ($res['data']['rows'] ?? []));

        return ['month' => $month, 'total' => (int) ($res['data']['total'] ?? count($rows))] + self::capped($rows, 100);
    }

    // ── WhatsApp, for the owner ──────────────────────────────────────────────

    /** @param array<string, mixed> $in */
    private function whatsappReplies(array $in, string $academyId): array
    {
        [$day, $desk, $wrong] = $this->dayAndDesk($in, $academyId);
        $now = CarbonImmutable::now();

        return $wrong ?? ChatLookups::replies($academyId, $day ?? $now, $desk, $now);
    }

    /** @param array<string, mixed> $in */
    private function whatsappConversations(array $in, string $academyId): array
    {
        [$day, $desk, $wrong] = $this->dayAndDesk($in, $academyId);
        if ($wrong !== null) {
            return $wrong;
        }
        $name = Str::limit(trim((string) ($in['name'] ?? '')), 80, '');
        $words = Str::limit(trim((string) ($in['words'] ?? '')), 80, '');
        if (($name !== '' && mb_strlen($name) < 2) || ($words !== '' && mb_strlen($words) < 2)) {
            return self::bad('Give at least two letters.');
        }
        $tz = $this->timezone($academyId);
        $at = fn (?string $ts): ?string => $ts === null ? null : CarbonImmutable::parse($ts)->setTimezone($tz)->format('Y-m-d H:i');
        $found = ChatLookups::find($academyId, ['name' => $name, 'words' => $words, 'desk' => $desk, 'day' => $day]);

        return [
            'found' => count($found),
            'conversations' => array_map(fn (array $c): array => array_filter([
                'conversation_id' => $c['id'], 'with' => $c['name'], 'kind' => $c['source'] === 'GROUP' ? 'group' : 'private chat',
                'who_they_are' => match ($c['known_as']) {
                    'GUARDIAN' => 'parent', 'STUDENT' => 'student', 'TEACHER' => 'teacher', default => null,
                },
                'desk' => $c['desk'], 'number' => $c['line'], 'whose_number' => $c['rep'],
                'last_message_at' => $at($c['last_at']), 'waiting_for_an_answer_since' => $at($c['waiting_since']), 'matching_line' => $c['match'],
            ], fn (mixed $v): bool => $v !== null), $found),
            'note' => count($found) >= ChatLookups::FOUND ? 'Only the latest '.ChatLookups::FOUND.' are listed.' : null,
            'seen' => ChatLookups::coverage($academyId, $desk),
        ];
    }

    /** @param array<string, mixed> $in */
    private function whatsappMessages(array $in, string $academyId): array
    {
        $tz = $this->timezone($academyId);
        $days = [];
        foreach (['from', 'to'] as $key) {
            if (isset($in[$key]) && preg_match(self::DATE, (string) $in[$key]) !== 1) {
                return self::bad("Give `{$key}` as YYYY-MM-DD.");
            }
            $days[$key] = isset($in[$key]) ? CarbonImmutable::parse((string) $in[$key], $tz)->startOfDay() : null;
        }
        $from = $days['from'] ?? $days['to'];
        $to = ($days['to'] ?? $days['from'])?->addDay();
        $max = (int) config('ai.assistant.max_rows', 60);
        $thread = ChatLookups::thread($academyId, (string) ($in['conversation_id'] ?? ''), $max, $from, $to);
        if ($thread === null) {
            return ['__error' => 'not_found', 'message' => 'There is no such conversation. Take the id from whatsapp_conversations.'];
        }

        return array_filter([
            'with' => $thread['name'], 'kind' => $thread['source'] === 'GROUP' ? 'group' : 'private chat', 'desk' => $thread['desk'],
            'number' => $thread['line'], 'whose_number' => $thread['rep'],
            'waiting_for_an_answer_since' => $thread['waiting_since'] !== null ? CarbonImmutable::parse($thread['waiting_since'])->setTimezone($tz)->format('Y-m-d H:i') : null,
            'messages' => array_map(fn (array $m): array => ['at' => $m['at']->format('Y-m-d H:i'), 'who' => $m['who'], 'text' => $m['text']], $thread['messages']),
            'note' => $thread['more_before'] ? "Only the latest {$max} are listed: there are earlier ones. Ask for a day to read them." : ($thread['messages'] === [] ? 'Nothing was written on those days.' : null),
        ], fn (mixed $v): bool => $v !== null);
    }

    /** @param array<string, mixed> $in */
    private function whatsappNotes(array $in, string $academyId): array
    {
        [$day, $desk, $wrong] = $this->dayAndDesk($in, $academyId);

        return $wrong ?? ChatLookups::notes($academyId, $day, $day, $desk);
    }

    /**
     * @param  array<string, mixed>  $in
     * @return array{0: ?CarbonImmutable, 1: ?string, 2: ?array{__error: string, message: string}} the day (its start, on the academy's clock), the desk, or what is wrong
     */
    private function dayAndDesk(array $in, string $academyId): array
    {
        if (isset($in['day']) && preg_match(self::DATE, (string) $in['day']) !== 1) {
            return [null, null, self::bad('Give `day` as YYYY-MM-DD.')];
        }
        if (isset($in['desk']) && ! in_array($in['desk'], Desks::DESKS, true)) {
            return [null, null, self::bad('`desk` must be one of: '.implode(', ', Desks::DESKS).'.')];
        }
        $day = isset($in['day']) ? CarbonImmutable::parse((string) $in['day'], $this->timezone($academyId))->startOfDay() : null;

        return [$day, $in['desk'] ?? null, null];
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private function timezone(string $academyId): string
    {
        // Filter by id: a Super Admin inside an academy can read every academy's row.
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
    }

    /** @return array{date: ?string, time: ?string} on the academy's clock */
    private static function when(?string $utc, string $tz): array
    {
        if ($utc === null || $utc === '') {
            return ['date' => null, 'time' => null];
        }
        $at = CarbonImmutable::parse($utc)->setTimezone($tz);

        return ['date' => $at->format('Y-m-d'), 'time' => $at->format('H:i')];
    }

    /** A student's price with what it is the price OF: a package student's figure is an hour's rate. */
    private static function price(mixed $minor, ?string $currency, ?string $basis): string
    {
        $of = match ((string) $basis) {
            'PER_SESSION' => 'per lesson',
            'PER_MONTH' => 'per month',
            'PER_HOUR' => 'per hour',
            'PER_PACKAGE' => 'per hour of lessons (billed by packages of hours, not monthly)',
            'FREE' => '(free student, never billed)',
            default => '',
        };

        return trim(self::money($minor).' '.($currency ?? '').' '.$of);
    }

    /** Minor units to the currency's whole units, as text, so nothing is rounded on the way. */
    private static function money(mixed $minor): string
    {
        return number_format(((int) $minor) / 100, 2, '.', '');
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return array{rows: list<array<string, mixed>>, note?: string}
     */
    private static function capped(array $rows, ?int $max = null): array
    {
        $max ??= (int) config('ai.assistant.max_rows', 60);
        if (count($rows) <= $max) {
            return ['rows' => $rows];
        }

        return [
            'rows' => array_slice($rows, 0, $max),
            'note' => 'Only the first '.$max.' of '.count($rows).' rows are listed. Say so, and offer a narrower question.',
        ];
    }

    /** @return array{__error: string, message: string} */
    private static function bad(string $message): array
    {
        return ['__error' => 'bad_input', 'message' => $message];
    }

    /**
     * @param  array{status: int, data: mixed}  $res
     * @return array{__error: string, message: string}
     */
    private static function refused(array $res): array
    {
        return match (true) {
            $res['status'] === 403 => ['__error' => 'not_allowed', 'message' => 'The person asking is not allowed to see this. Tell them so; do not guess the answer.'],
            $res['status'] === 402 => ['__error' => 'not_in_plan', 'message' => 'This academy does not have this feature. Say so.'],
            $res['status'] === 404 => ['__error' => 'not_found', 'message' => 'Nothing was found for that.'],
            $res['status'] === 422 => ['__error' => 'bad_input', 'message' => 'The look-up did not accept these values: '.json_encode($res['data']['errors'] ?? [])],
            default => ['__error' => 'failed', 'message' => 'This look-up failed. Say you could not read it; do not guess.'],
        };
    }

    /** @return array{ok: bool, content: string} */
    private static function fail(string $code, string $message): array
    {
        return ['ok' => false, 'content' => (string) json_encode(['error' => $code, 'message' => $message], JSON_UNESCAPED_UNICODE)];
    }
}
