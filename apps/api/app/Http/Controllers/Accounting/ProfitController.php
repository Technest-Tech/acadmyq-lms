<?php

declare(strict_types=1);

namespace App\Http\Controllers\Accounting;

use App\Http\Controllers\Controller;
use App\Services\Ledger;
use App\Services\Treasury;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * صرف من الأرباح — the owner's month and what she took out of it (Lingo 2026-11-30, `profit_draws`).
 *
 *   GET  /accounting/profit?month=Y-m             the month: money in, money out by category, the
 *                                                 profit and its share of the income, then how the
 *                                                 profit was spent (the draws charged to that month)
 *   POST /accounting/profit-draws                 take money out of an account against a month's profit
 *   PATCH /accounting/profit-draws/{id}           correct it
 *   POST /accounting/profit-draws/{id}/void
 *
 * "دي تبقى بتتفتح لي أنا بس، لا بتبان للحسابات ولا … لأي حد": the academy's owner only — not a
 * permission a role could be handed — and only with the switch on. The month is cash, as the owner
 * reads it: what was collected against what was spent, both by the day they happened. A draw is not
 * spending: it comes out of what is left.
 */
final class ProfitController extends Controller
{
    public const CAPABILITY = 'profit_draws';

    public function __construct(private readonly Treasury $treasury) {}

    /** Whether this request may see the owner's draws: the owner, with the switch on. */
    public static function seesDraws(): bool
    {
        $ctx = app(AuthContext::class);

        return $ctx->role === 'ACADEMY_OWNER' && $ctx->academyId !== null
            && Entitlement::hasCapability((string) $ctx->academyId, self::CAPABILITY);
    }

    public function show(Request $request): JsonResponse
    {
        $this->guard();
        $academyId = $this->academyId();
        $today = $this->today($academyId);
        $data = $request->validate(['month' => ['sometimes', 'nullable', 'date_format:Y-m']]);
        $month = $data['month'] ?? substr($today, 0, 7);
        $from = $month.'-01';
        $to = Carbon::parse($from)->endOfMonth()->format('Y-m-d');
        [$year, $m] = array_map('intval', explode('-', $month));

        $income = DB::table('receipts')->whereNull('voided_at')->where('source', '<>', Ledger::SOURCE_OPENING)->whereBetween('received_on', [$from, $to])
            ->groupBy('currency')->get(['currency', DB::raw('sum(amount_minor) as amount')])->pluck('amount', 'currency');

        $categories = [];
        foreach (DB::table('expenses as e')->join('expense_categories as c', 'c.id', '=', 'e.category_id')
            ->whereNull('e.voided_at')->whereBetween('e.spent_on', [$from, $to])
            ->groupBy('c.id', 'c.name', 'e.currency')
            ->get(['c.name', 'e.currency', DB::raw('sum(e.amount_minor) as amount'), DB::raw('count(*) as n')]) as $r) {
            $categories[] = ['name' => (string) $r->name, 'currency' => (string) $r->currency, 'amount_minor' => (int) $r->amount, 'count' => (int) $r->n];
        }
        usort($categories, fn ($a, $b) => $b['amount_minor'] <=> $a['amount_minor']);

        $draws = DB::table('profit_draws as d')->join('cash_accounts as a', 'a.id', '=', 'd.cash_account_id')->leftJoin('users as u', 'u.id', '=', 'd.created_by')
            ->whereNull('d.voided_at')->where('d.profit_year', $year)->where('d.profit_month', $m)
            ->orderByDesc('d.drawn_on')->orderByDesc('d.created_at')
            ->get(['d.*', 'a.name as account', 'u.full_name as by'])
            ->map(fn ($d) => $this->drawRow($d))->all();

        $purposes = [];
        foreach ($draws as $d) {
            $key = $d['purpose'].'|'.$d['currency'];
            $purposes[$key] ??= ['purpose' => $d['purpose'], 'currency' => $d['currency'], 'amount_minor' => 0, 'count' => 0];
            $purposes[$key]['amount_minor'] += $d['amount_minor'];
            $purposes[$key]['count']++;
        }
        $purposes = array_values($purposes);
        usort($purposes, fn ($a, $b) => $b['amount_minor'] <=> $a['amount_minor']);

        $spent = [];
        foreach ($categories as $c) {
            $spent[$c['currency']] = ($spent[$c['currency']] ?? 0) + $c['amount_minor'];
        }
        $drawn = [];
        foreach ($draws as $d) {
            $drawn[$d['currency']] = ($drawn[$d['currency']] ?? 0) + $d['amount_minor'];
        }
        $currencies = [];
        foreach (collect($income->keys())->merge(array_keys($spent))->merge(array_keys($drawn))->unique()->sort() as $c) {
            $in = (int) ($income[$c] ?? 0);
            $out = (int) ($spent[$c] ?? 0);
            $profit = $in - $out;
            $currencies[] = [
                'currency' => (string) $c,
                'income_minor' => $in,
                'expenses_minor' => $out,
                'profit_minor' => $profit,
                // The profit's share of the income — none when nothing came in.
                'margin_percent' => $in > 0 ? round($profit / $in * 100, 1) : null,
                'drawn_minor' => (int) ($drawn[$c] ?? 0),
                'left_minor' => $profit - (int) ($drawn[$c] ?? 0),
            ];
        }

        return response()->json([
            'month' => $month,
            'today' => $today,
            'currencies' => $currencies,
            'categories' => $categories,
            'draws' => $draws,
            'purposes' => $purposes,
            // What she has drawn for before, to pick from again.
            'known_purposes' => DB::table('profit_draws')->whereNull('voided_at')->groupBy('purpose')
                ->orderByRaw('max(created_at) desc')->limit(30)->pluck('purpose')->map(fn ($p) => (string) $p)->all(),
            'accounts' => DB::table('cash_accounts')->where('is_active', true)->orderBy('sort_order')->orderBy('created_at')->get(['id', 'name', 'kind', 'currency'])
                ->map(fn ($a) => ['id' => (string) $a->id, 'name' => (string) $a->name, 'kind' => (string) $a->kind, 'currency' => (string) $a->currency])->all(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->guard();
        $academyId = $this->academyId();
        $today = $this->today($academyId);
        $data = $request->validate([
            'cash_account_id' => ['required', 'uuid'],
            'amount_minor' => ['required', 'integer', 'min:1', 'max:100000000000'],
            'drawn_on' => ['nullable', 'date_format:Y-m-d', 'before_or_equal:'.$today],
            'profit_month' => ['nullable', 'date_format:Y-m'],
            'purpose' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:1000'],
        ]);
        $purpose = trim((string) $data['purpose']);
        if ($purpose === '') {
            throw ValidationException::withMessages(['purpose' => ['Say what it was for. / اكتب فيما صُرف.']]);
        }
        $account = DB::table('cash_accounts')->where('id', $data['cash_account_id'])->where('is_active', true)->first();
        if ($account === null) {
            throw ValidationException::withMessages(['cash_account_id' => ['Choose an open account. / اختر خزنة مفعّلة.']]);
        }
        $on = $data['drawn_on'] ?? $today;
        if ($on < Carbon::parse($account->opening_on)->format('Y-m-d')) {
            throw ValidationException::withMessages(['drawn_on' => ['That day is before this account was opened. / هذا اليوم قبل فتح الخزنة.']]);
        }
        $this->treasury->assertOpenDay((string) $account->id, $on);
        [$year, $month] = array_map('intval', explode('-', $data['profit_month'] ?? substr($on, 0, 7)));

        $id = (string) Str::uuid();
        $number = DB::transaction(function () use ($id, $academyId, $account, $on, $year, $month, $data, $purpose) {
            $number = $this->treasury->nextNumber($academyId, 'profit_draw', 'D');
            DB::table('profit_draws')->insert([
                'id' => $id, 'academy_id' => $academyId, 'number' => $number, 'cash_account_id' => $account->id, 'drawn_on' => $on,
                'profit_year' => $year, 'profit_month' => $month, 'amount_minor' => (int) $data['amount_minor'], 'currency' => $account->currency,
                'purpose' => $purpose, 'description' => $this->clean($data['description'] ?? null), 'created_by' => app(AuthContext::class)->userId,
            ]);

            return $number;
        });
        $this->audit('profit_draw.recorded', $id, ['number' => $number, 'amount_minor' => (int) $data['amount_minor'], 'account' => $account->name, 'purpose' => $purpose]);

        return response()->json(['id' => $id, 'number' => $number], 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $this->guard();
        $academyId = $this->academyId();
        $data = $request->validate([
            'amount_minor' => ['sometimes', 'integer', 'min:1', 'max:100000000000'],
            'drawn_on' => ['sometimes', 'date_format:Y-m-d', 'before_or_equal:'.$this->today($academyId)],
            'profit_month' => ['sometimes', 'date_format:Y-m'],
            'purpose' => ['sometimes', 'string', 'max:120'],
            'description' => ['sometimes', 'nullable', 'string', 'max:1000'],
        ]);
        $d = DB::table('profit_draws')->where('id', $id)->whereNull('voided_at')->first();
        if ($d === null) {
            abort(404, 'Not found.');
        }
        // The account's closed days stay true, on the old date and on the new one.
        $this->treasury->assertOpenDay((string) $d->cash_account_id, (string) $d->drawn_on);
        if (isset($data['drawn_on'])) {
            $this->treasury->assertOpenDay((string) $d->cash_account_id, (string) $data['drawn_on']);
            $opening = (string) DB::table('cash_accounts')->where('id', $d->cash_account_id)->value('opening_on');
            if ($data['drawn_on'] < Carbon::parse($opening)->format('Y-m-d')) {
                throw ValidationException::withMessages(['drawn_on' => ['That day is before this account was opened. / هذا اليوم قبل فتح الخزنة.']]);
            }
        }
        if (array_key_exists('purpose', $data) && trim((string) $data['purpose']) === '') {
            throw ValidationException::withMessages(['purpose' => ['Say what it was for. / اكتب فيما صُرف.']]);
        }

        $changes = [];
        if (isset($data['amount_minor']) && (int) $data['amount_minor'] !== (int) $d->amount_minor) {
            $changes['amount_minor'] = (int) $data['amount_minor'];
        }
        if (isset($data['drawn_on']) && $data['drawn_on'] !== Carbon::parse($d->drawn_on)->format('Y-m-d')) {
            $changes['drawn_on'] = $data['drawn_on'];
        }
        if (isset($data['profit_month'])) {
            [$y, $m] = array_map('intval', explode('-', $data['profit_month']));
            if ($y !== (int) $d->profit_year || $m !== (int) $d->profit_month) {
                $changes['profit_year'] = $y;
                $changes['profit_month'] = $m;
            }
        }
        if (isset($data['purpose']) && trim((string) $data['purpose']) !== (string) $d->purpose) {
            $changes['purpose'] = trim((string) $data['purpose']);
        }
        if (array_key_exists('description', $data) && $this->clean($data['description']) !== $d->description) {
            $changes['description'] = $this->clean($data['description']);
        }
        if ($changes === []) {
            return response()->json(['ok' => true, 'changed' => []]);
        }
        DB::table('profit_draws')->where('id', $id)->update($changes + ['updated_at' => now()]);
        $this->audit('profit_draw.updated', $id, [
            'number' => $d->number,
            'before' => array_map(fn ($f) => $d->{$f} ?? null, array_combine(array_keys($changes), array_keys($changes))),
            'after' => $changes,
        ]);

        return response()->json(['ok' => true, 'changed' => array_keys($changes)]);
    }

    public function void(Request $request, string $id): JsonResponse
    {
        $this->guard();
        $data = $request->validate(['reason' => ['required', 'string', 'min:3', 'max:500']]);
        $d = DB::table('profit_draws')->where('id', $id)->whereNull('voided_at')->first();
        if ($d === null) {
            abort(404, 'Not found.');
        }
        $this->treasury->assertOpenDay((string) $d->cash_account_id, (string) $d->drawn_on);
        DB::table('profit_draws')->where('id', $id)->update([
            'voided_at' => now(), 'voided_by' => app(AuthContext::class)->userId, 'void_reason' => trim((string) $data['reason']),
        ]);
        $this->audit('profit_draw.voided', $id, ['number' => $d->number, 'amount_minor' => (int) $d->amount_minor, 'reason' => $data['reason']]);

        return response()->json(['ok' => true]);
    }

    // ── internals ───────────────────────────────────────────────────────────

    /** The owner, with the switch on — anyone else is told there is nothing here. */
    private function guard(): void
    {
        if (! self::seesDraws()) {
            abort(403, 'Only the academy owner can open this. / هذه الصفحة لمالك الأكاديمية فقط.');
        }
    }

    /** @return array<string, mixed> */
    private function drawRow(object $d): array
    {
        return [
            'id' => (string) $d->id,
            'number' => (string) $d->number,
            'drawn_on' => Carbon::parse($d->drawn_on)->format('Y-m-d'),
            'profit_month' => sprintf('%04d-%02d', (int) $d->profit_year, (int) $d->profit_month),
            'amount_minor' => (int) $d->amount_minor,
            'currency' => (string) $d->currency,
            'cash_account_id' => (string) $d->cash_account_id,
            'account' => (string) $d->account,
            'purpose' => (string) $d->purpose,
            'description' => $d->description,
            'by' => $d->by,
        ];
    }

    private function clean(mixed $value): ?string
    {
        $v = is_string($value) ? trim($value) : null;

        return $v === null || $v === '' ? null : $v;
    }

    /** @param  array<string, mixed>  $after */
    private function audit(string $action, string $id, array $after): void
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, 'profit_draw', $id, $this->academyId(), $ctx->userId, $ctx->role, after: $after);
    }

    private function today(string $academyId): string
    {
        return Carbon::now((string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC'))->format('Y-m-d');
    }

    private function academyId(): string
    {
        return (string) app(AuthContext::class)->academyId;
    }
}
