<?php

declare(strict_types=1);

namespace App\Services\Ai;

use Illuminate\Support\Str;
use Throwable;

/**
 * What the Super Admin's assistant can look up: pages of his own panel, read through
 * {@see InternalApi::platform()}. All READ ONLY.
 *
 * Only named fields go to the model: no phone numbers, emails, payment links, receipts or ids.
 */
final class PlatformTools
{
    private const LOOKUPS = [
        'clients' => 'The clients (academies, centres, course trainers): name, type, status, services, size, last sign-in, trial end, what each pays and owes. Filter by part of a name, by status, or leave both out for all of them.',
        'dues' => 'Who owes the company money: late instalments, those due this week and later this month, payment proofs waiting for review, trials ending, clients with no agreed price, and the totals per currency (collected this month, monthly subscriptions, overdue).',
        'payments' => 'Payments received from clients, newest first, with the total per currency.',
        'attention' => 'Clients that need attention and why (WhatsApp disconnected, nobody signs in, unmarked lessons, and so on), the serious ones first.',
        'support' => 'Support requests from clients, with their status and priority.',
        'sales_leads' => 'Prospects in the sales pipeline: stage, offer, follow-up day, and how many are in each stage.',
        'company' => 'The company itself: team and salaries, expenses, the monthly cost of each client, and open tasks.',
        'ai_usage' => 'What each client\'s AI assistant has cost the company this month, in US dollars.',
    ];

    public function __construct(private readonly InternalApi $api) {}

    /** @return list<array{name: string, description: string, inputSchema: array<string, mixed>}> */
    public static function definitions(): array
    {
        $text = fn (string $what): array => ['type' => 'string', 'description' => $what];
        $inputs = [
            'clients' => ['search' => $text('Part of the client\'s name'), 'status' => ['type' => 'string', 'enum' => ['ACTIVE', 'TRIAL', 'SUSPENDED']]],
            'payments' => ['month' => $text('A month as YYYY-MM; leave out for the latest payments')],
            'support' => ['status' => ['type' => 'string', 'enum' => ['OPEN', 'CLOSED', 'ALL'], 'description' => 'Default: OPEN']],
            'sales_leads' => ['due_only' => ['type' => 'boolean', 'description' => 'Only leads whose follow-up day has come'], 'search' => $text('Part of a name')],
        ];

        $out = [];
        foreach (self::LOOKUPS as $name => $description) {
            $out[] = ['name' => $name, 'description' => $description, 'inputSchema' => [
                'type' => 'object',
                'properties' => $inputs[$name] ?? new \stdClass,
                'required' => [],
                'additionalProperties' => false,
            ]];
        }

        return $out;
    }

    /**
     * Never throws: a failure is an answer the model can read.
     *
     * @param  array<string, mixed>  $input
     * @return array{ok: bool, content: string}
     */
    public function run(string $name, array $input): array
    {
        try {
            $data = match ($name) {
                'clients' => $this->clients($input),
                'dues' => $this->dues(),
                'payments' => $this->payments($input),
                'attention' => $this->attention(),
                'support' => $this->support($input),
                'sales_leads' => $this->leads($input),
                'company' => $this->company(),
                'ai_usage' => $this->aiUsage(),
                default => null,
            };
        } catch (Throwable $e) {
            report($e);
            $data = null;
        }

        return $data === null ? self::failed() : self::told($data);
    }

    /** @return array{ok: bool, content: string} */
    public static function failed(): array
    {
        return ['ok' => false, 'content' => '{"error":"failed","message":"This look-up failed. Say you could not read it; do not guess."}'];
    }

    /** @return array{ok: bool, content: string} */
    public static function told(array $data): array
    {
        return ['ok' => true, 'content' => (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)];
    }

    /** @return array<string, mixed> */
    private function read(string $path, array $query = []): array
    {
        $res = $this->api->platform($path, $query);
        if ($res['status'] !== 200 || ! is_array($res['data'])) {
            throw new \RuntimeException("platform look-up {$path} answered {$res['status']}");
        }

        return $res['data'];
    }

    private function clients(array $in): array
    {
        $search = self::plain((string) ($in['search'] ?? ''));
        $rows = collect($this->read('/admin/clients')['clients'] ?? [])
            ->filter(fn (array $c): bool => ($search === '' || str_contains(self::plain((string) $c['name']), $search))
                && (! isset($in['status']) || $c['status'] === $in['status']))
            ->map(fn (array $c): array => array_filter([
                'name' => $c['name'],
                'type' => $c['client_type'],
                'kind' => $c['profile'] ?? null,
                'status' => $c['status'],
                'suspended_reason' => $c['suspended_reason'] ?? null,
                'joined' => self::day($c['created_at'] ?? null),
                'last_sign_in' => self::day($c['last_login_at'] ?? null) ?? 'never',
                'students' => $c['student_count'] ?? null,
                'teachers' => $c['teacher_count'] ?? null,
                'lessons_this_month' => $c['lessons_this_month'] ?? null,
                'services' => collect($c['modules'] ?? [])->map(fn (array $m): string => $m['module'].' '.$m['status'].($m['is_trial'] ? ' (trial until '.self::day($m['trial_end'] ?? null).')' : ''))->all(),
                'pays' => isset($c['account']['recurring']['amount_minor'])
                    ? self::money($c['account']['recurring']['amount_minor'], $c['account']['recurring']['currency']).' '.$c['account']['recurring']['interval'] : 'no agreed subscription',
                'next_due' => self::day($c['account']['next_due_on'] ?? null),
                'overdue' => self::perCurrency($c['account']['overdue'] ?? []),
            ], fn (mixed $v): bool => $v !== null && $v !== []))
            ->values();

        return ['matching' => $rows->count(), 'by_status' => $rows->countBy('status')->all()] + self::capped($rows->all());
    }

    private function dues(): array
    {
        $d = $this->read('/admin/finance/dues');
        $line = fn (array $r): array => [
            'client' => $r['academy_name'] ?? $r['client_name'], 'for' => $r['title'], 'due_on' => $r['due_on'],
            'remaining' => self::money($r['remaining_minor'], $r['currency']), 'days_late' => max(0, (int) $r['days_late']),
        ];

        return [
            'totals' => array_map(fn (array $t): array => [
                'currency' => $t['currency'],
                'collected_this_month' => self::money($t['month_minor'], $t['currency']),
                'overdue' => self::money($t['overdue_minor'], $t['currency']),
                'not_yet_due' => self::money($t['upcoming_minor'], $t['currency']),
                'monthly_subscriptions' => self::money($t['mrr_minor'], $t['currency']),
            ], $d['totals'] ?? []),
            'late' => array_map($line, $d['late'] ?? []),
            'due_this_week' => array_map($line, $d['week'] ?? []),
            'due_later_this_month' => array_map($line, $d['month'] ?? []),
            'proofs_waiting' => array_map(fn (array $p): array => ['client' => $p['academy_name'] ?? $p['client_name'], 'amount' => self::money($p['amount_minor'], $p['currency']), 'sent' => self::day($p['created_at'])], $d['proofs'] ?? []),
            'trials' => array_map(fn (array $t): array => ['client' => $t['name'], 'ends' => self::day($t['trial_end']), 'days_left' => $t['days']], $d['trials'] ?? []),
            'no_agreed_price' => array_column($d['unagreed'] ?? [], 'name'),
        ];
    }

    private function payments(array $in): array
    {
        $month = (string) ($in['month'] ?? '');
        if ($month !== '' && ! preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $month)) {
            return ['error' => 'month must be YYYY-MM'];
        }
        $d = $this->read('/admin/finance/payments', ['pageSize' => 60] + ($month === '' ? [] : ['filter' => ['month' => $month]]));

        return [
            'count' => $d['total'],
            'totals' => array_map(fn (array $s): string => self::money($s['amount_minor'], $s['currency']), $d['sums'] ?? []),
            'rows' => array_map(fn (array $p): array => ['paid_on' => $p['paid_on'], 'client' => $p['client_name'], 'for' => $p['deal_title'], 'amount' => self::money($p['amount_minor'], $p['currency']), 'method' => $p['method']], $d['rows']),
        ];
    }

    private function attention(): array
    {
        $d = $this->read('/admin/system/attention');

        return ['counts' => $d['counts'] ?? null] + self::capped(array_map(fn (array $c): array => [
            'client' => $c['name'], 'severity' => $c['severity'],
            'why' => array_map(fn (array $i): array => ['reason' => $i['code'] === 'overdue_lessons' ? 'unmarked_lessons' : $i['code'], 'details' => self::spelled($i['params'] ?? [])], $c['items']),
        ], $d['clients'] ?? []));
    }

    /**
     * An attention item's details, with what is owed written out: the page keeps it in hundredths per
     * currency, which read as pounds would be a hundred times the debt.
     *
     * @return array<string, mixed>|null
     */
    private static function spelled(array $params): ?array
    {
        if (is_array($params['overdue'] ?? null)) {
            $params['overdue'] = self::perCurrency($params['overdue']);
        }

        return $params === [] ? null : $params;
    }

    private function support(array $in): array
    {
        $status = in_array($in['status'] ?? 'OPEN', ['OPEN', 'CLOSED', 'ALL'], true) ? ($in['status'] ?? 'OPEN') : 'OPEN';
        $d = $this->read('/admin/support', ['pageSize' => 50] + ($status === 'ALL' ? [] : ['filter' => ['status' => $status]]));

        return ['matching' => $d['total'], 'rows' => array_map(fn (array $r): array => [
            'number' => $r['number'], 'client' => $r['academy']['name'] ?? null, 'title' => $r['title'], 'kind' => $r['kind'],
            'priority' => $r['priority'], 'status' => $r['status'], 'unread' => $r['unread'], 'opened' => self::day($r['createdAt']), 'last_activity' => self::day($r['lastActivityAt']),
        ], $d['rows'])];
    }

    private function leads(array $in): array
    {
        $d = $this->read('/admin/sales/leads', ['pageSize' => 60]
            + (($in['due_only'] ?? false) === true ? ['filter' => ['due' => 'true']] : [])
            + (trim((string) ($in['search'] ?? '')) === '' ? [] : ['search' => (string) $in['search']]));

        return ['matching' => $d['total'], 'counts' => $d['counts'] ?? null, 'rows' => array_map(fn (array $l): array => array_filter([
            'name' => $l['name'], 'academy' => $l['academy_name'], 'wants' => $l['kind'], 'students' => $l['students_count'], 'stage' => $l['stage'],
            'offer' => $l['offer'], 'follow_up_on' => $l['follow_up_on'], 'follow_up_due' => $l['follow_up_due'],
            'last_contact' => self::day($l['last_contact_at']), 'lost_reason' => $l['lost_reason'],
        ], fn (mixed $v): bool => $v !== null), $d['rows'])];
    }

    private function company(): array
    {
        $d = $this->read('/admin/company');
        $names = array_column($this->read('/admin/clients')['clients'] ?? [], 'name', 'id');
        $members = array_column($d['members'] ?? [], 'name', 'id');

        return [
            'team' => array_map(fn (array $m): array => ['name' => $m['name'], 'job' => $m['role'], 'monthly_salary' => self::money($m['salary_minor'], 'EGP'), 'active' => $m['active']], $d['members'] ?? []),
            'salaries_paid' => array_map(fn (array $s): array => ['name' => $members[$s['member_id'] ?? ''] ?? null, 'month' => substr((string) ($s['month'] ?? ''), 0, 7), 'amount' => self::money($s['amount_minor'] ?? 0, 'EGP')], $d['salaries'] ?? []),
            'expenses_note' => 'FIXED repeats every month from spent_on until ended_on; the others count once.',
            'expenses' => array_map(fn (array $e): array => ['title' => $e['title'], 'category' => $e['category'], 'amount' => self::money($e['amount_minor'], 'EGP'), 'spent_on' => $e['spent_on'], 'ended_on' => $e['ended_on']], array_slice($d['expenses'] ?? [], 0, 100)),
            'client_monthly_costs' => array_map(fn (array $c): array => ['client' => $names[$c['client_id']] ?? null, 'cost' => self::money($c['monthly_minor'], 'EGP')], $d['client_costs'] ?? []),
            'tasks' => array_map(fn (array $t): array => ['title' => $t['title'] ?? null, 'due_on' => $t['due_on'] ?? null, 'done' => ($t['done_at'] ?? null) !== null], $d['tasks'] ?? []),
        ];
    }

    private function aiUsage(): array
    {
        $d = $this->read('/admin/ai/usage');
        $usd = fn (int $micros): string => number_format($micros / 1_000_000, 4, '.', '').' USD';

        return ['month' => $d['month'], 'total' => $usd((int) $d['total_micros']), 'clients' => array_map(fn (array $c): array => ['client' => $c['name'], 'cost' => $usd((int) $c['cost_micros'])], $d['clients'])];
    }

    private static function money(mixed $minor, ?string $currency): string
    {
        return number_format(((int) $minor) / 100, 2, '.', '').' '.$currency;
    }

    /** @return list<string> */
    private static function perCurrency(array $amounts): array
    {
        return array_values(array_map(fn (mixed $minor, string $currency): string => self::money($minor, $currency), $amounts, array_keys($amounts)));
    }

    private static function day(?string $at): ?string
    {
        return $at === null || $at === '' ? null : substr($at, 0, 10);
    }

    /** Letters people write either way are read as one, as in the panel's own search. */
    public static function plain(string $text): string
    {
        return trim(str_replace(['أ', 'إ', 'آ', 'ى', 'ة'], ['ا', 'ا', 'ا', 'ي', 'ه'], Str::lower($text)));
    }

    /** @return array<string, mixed> */
    private static function capped(array $rows): array
    {
        $max = (int) config('ai.assistant.max_rows', 60);

        return ['rows' => array_slice($rows, 0, $max)] + (count($rows) > $max ? ['note' => "Only the first {$max} rows are listed. Say so."] : []);
    }
}
