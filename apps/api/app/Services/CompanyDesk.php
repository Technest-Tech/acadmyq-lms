<?php

declare(strict_types=1);

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * Everything the panel knows about the company itself, in one read: its people and what they were paid,
 * what it spent, what each client costs to run, the tasks written by hand, what was put off or handed
 * over, and the how-to notes. It is a handful of rows, so every write answers with the whole of it and
 * no two pages can disagree. The arithmetic (what a month cost, what is left) is the page's.
 *
 * Money here is EGP: it is what the company pays its own bills in.
 */
final class CompanyDesk
{
    public const SCOPES = ['quran', 'centre', 'courses', 'whatsapp'];

    public const ROLES = ['FINANCE', 'SUPPORT', 'SALES', 'OPERATIONS'];

    /** `platform_settings` key: whether tasks are shared out and salaries count, or the owner works alone. */
    public const TEAM_MODE = 'team_mode';

    /** `platform_settings` key: how many days the panel offers when it starts a trial. */
    public const TRIAL_DAYS = 'trial_days';

    /** `platform_settings` key: whether the bell is lit by work nobody has looked at yet. On until switched off. */
    public const TASK_ALERTS = 'task_alerts';

    /** Tasks finished longer ago than this are no longer sent; the row stays. */
    private const DONE_DAYS = 30;

    /** The desk's clock: a month and a day here are Cairo's. */
    public static function today(): CarbonImmutable
    {
        return CarbonImmutable::now('Africa/Cairo')->startOfDay();
    }

    /** @return array<string, mixed> */
    public function read(): array
    {
        return [
            'today' => self::today()->toDateString(),
            'team_mode' => $this->teamMode(),
            'trial_days' => $this->trialDays(),
            'task_alerts' => $this->setting(self::TASK_ALERTS) !== false,
            'members' => DB::table('company_members')->orderBy('created_at')->orderBy('id')
                ->get(['id', 'name', 'role', 'salary_minor', 'active'])->all(),
            'salaries' => DB::table('company_salaries')->orderByDesc('month')->orderBy('paid_at')
                ->selectRaw('id, member_id, month::text as month, amount_minor, paid_at, paid_by_name')
                ->get()->map(fn (object $r): object => $this->zoned($r, 'paid_at'))->all(),
            'expenses' => DB::table('company_expenses')->whereNull('removed_at')->orderByDesc('spent_on')->orderByDesc('id')
                ->selectRaw('id, title, scope, category, amount_minor, spent_on::text as spent_on, ended_on::text as ended_on, leads_count, customers_count, created_by_name')
                ->get()->all(),
            'client_costs' => DB::table('company_client_costs')->get(['client_id', 'monthly_minor'])->all(),
            'tasks' => DB::table('company_tasks as t')->leftJoin('academies as a', 'a.id', '=', 't.client_id')
                ->where(fn ($q) => $q->whereNull('t.done_at')->orWhereRaw('t.done_at > now() - make_interval(days => ?)', [self::DONE_DAYS]))
                ->orderBy('t.due_on')->orderBy('t.created_at')
                ->selectRaw('t.id, t.title, t.scope, t.client_id, a.name as client_name, t.due_on::text as due_on, t.member_id, t.created_by_name, t.done_at')
                ->get()->map(fn (object $r): object => $this->zoned($r, 'done_at'))->all(),
            'marks' => DB::table('company_work_marks')
                ->selectRaw('item, put_off_to::text as put_off_to, reason, member_id')->get()->all(),
            'guides' => DB::table('company_guides')->orderByDesc('created_at')->orderBy('id')->get(['id', 'title', 'body'])->all(),
        ];
    }

    public function teamMode(): bool
    {
        return $this->setting(self::TEAM_MODE) === true;
    }

    /** What the owner chose, or the system's own length when nothing sensible was. */
    public function trialDays(): int
    {
        $days = $this->setting(self::TRIAL_DAYS);

        return is_int($days) && $days >= 1 && $days <= 365 ? $days : (int) config('billing.trial_days', 5);
    }

    private function setting(string $key): mixed
    {
        $raw = DB::table('platform_settings')->where('key', $key)->value('value');

        return $raw === null ? null : json_decode((string) $raw, true);
    }

    private function zoned(object $row, string $field): object
    {
        if ($row->{$field} !== null) {
            $row->{$field} = CarbonImmutable::parse((string) $row->{$field})->toIso8601String();
        }

        return $row;
    }
}
