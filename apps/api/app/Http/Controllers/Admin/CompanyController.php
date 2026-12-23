<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\CompanyDesk;
use App\Support\Audit;
use App\Support\AuthContext;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Super Admin: the company's own people, spending and tasks (see the `company_desk` migration).
 * `platform.manage` only. Every write is audited and answers with the whole desk again.
 *
 * Nothing here moves money or messages anyone: a salary marked paid, like an expense, is a record of
 * something done outside the system.
 */
final class CompanyController extends Controller
{
    /** 99,999,999.99 EGP: past any real figure here, and far inside a bigint. */
    private const MAX_MINOR = 9_999_999_999;

    public function __construct(private readonly CompanyDesk $desk) {}

    public function show(): JsonResponse
    {
        Gate::authorize('platform.manage');

        return response()->json($this->desk->read());
    }

    // ── People ───────────────────────────────────────────────────────────────

    public function storeMember(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->text($request->validate([
            'name' => ['required', 'string', 'max:120'],
            'role' => ['required', Rule::in(CompanyDesk::ROLES)],
            'salary_minor' => ['required', 'integer', 'min:0', 'max:'.self::MAX_MINOR],
        ]), 'name');
        $this->refuseTakenName($data['name']);
        $id = (string) DB::table('company_members')->insertGetId($data);

        return $this->done('company.member_added', $id, ['name' => $data['name'], 'role' => $data['role']]);
    }

    public function updateMember(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $before = $this->row('company_members', $id);
        $data = $this->text($request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'role' => ['sometimes', Rule::in(CompanyDesk::ROLES)],
            'salary_minor' => ['sometimes', 'integer', 'min:0', 'max:'.self::MAX_MINOR],
            'active' => ['sometimes', 'boolean'],
        ]), 'name');
        if (isset($data['name'])) {
            $this->refuseTakenName($data['name'], except: $id);
        }
        if ($data !== []) {
            DB::table('company_members')->where('id', $id)->update($data + ['updated_at' => DB::raw('now()')]);
        }

        return $this->done('company.member_changed', $id, $data, array_intersect_key((array) $before, $data));
    }

    /** One person's salary for one month, at what their salary is now. */
    public function paySalary(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $month = $this->month($request->validate(['month' => ['required', 'date_format:Y-m']])['month']);
        $member = $this->row('company_members', $id);
        if (! $member->active || (int) $member->salary_minor === 0) {
            throw ValidationException::withMessages(['salary' => 'This person has no salary to pay.']);
        }
        if ($month->greaterThan(CompanyDesk::today())) {
            throw ValidationException::withMessages(['month' => 'That month has not started.']);
        }
        $written = DB::table('company_salaries')->insertOrIgnore([
            'member_id' => $id, 'month' => $month->toDateString(), 'amount_minor' => $member->salary_minor,
            'paid_by_name' => $request->user()?->full_name,
        ]);
        if ($written === 0) {
            throw ValidationException::withMessages(['salary' => 'This month is already paid.']);
        }

        return $this->done('company.salary_paid', $id, ['month' => $month->format('Y-m'), 'amount_minor' => (int) $member->salary_minor]);
    }

    /** A salary marked paid by mistake. */
    public function unpaySalary(string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $salary = $this->row('company_salaries', $id);
        DB::table('company_salaries')->where('id', $id)->delete();

        return $this->done('company.salary_unpaid', (string) $salary->member_id, [], ['month' => substr((string) $salary->month, 0, 7), 'amount_minor' => (int) $salary->amount_minor]);
    }

    // ── Spending ─────────────────────────────────────────────────────────────

    public function storeExpense(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->text($request->validate([
            'title' => ['required', 'string', 'max:200'],
            'scope' => ['present', 'nullable', Rule::in(CompanyDesk::SCOPES)],
            'category' => ['required', Rule::in(['FIXED', 'VARIABLE', 'MARKETING'])],
            'amount_minor' => ['required', 'integer', 'min:1', 'max:'.self::MAX_MINOR],
            'spent_on' => ['required', 'date_format:Y-m-d'],
            'leads_count' => ['exclude_unless:category,MARKETING', 'required', 'integer', 'min:0', 'max:1000000'],
            'customers_count' => ['exclude_unless:category,MARKETING', 'required', 'integer', 'min:0', 'lte:leads_count'],
        ]), 'title');
        $id = (string) DB::table('company_expenses')->insertGetId($data + ['created_by_name' => $request->user()?->full_name]);

        return $this->done('company.expense_added', $id, $data);
    }

    /**
     * Take an expense out, with the reason. A fixed one that already counted in earlier months stops
     * from the month being looked at and keeps those months as they were; anything else leaves entirely.
     */
    public function removeExpense(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->text($request->validate([
            'reason' => ['required', 'string', 'max:300'],
            'month' => ['required', 'date_format:Y-m'],
        ]), 'reason');
        $expense = $this->row('company_expenses', $id);
        $month = $this->month($data['month'])->toDateString();
        $stops = $expense->category === 'FIXED' && $month > substr((string) $expense->spent_on, 0, 7).'-01';
        DB::table('company_expenses')->where('id', $id)->update(
            ['removed_reason' => $data['reason']] + ($stops ? ['ended_on' => $month] : ['removed_at' => DB::raw('now()')]),
        );

        return $this->done($stops ? 'company.expense_stopped' : 'company.expense_removed', $id, $data, ['title' => $expense->title, 'amount_minor' => (int) $expense->amount_minor]);
    }

    /** What running this client costs a month; null = we do not know. */
    public function setClientCost(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $minor = $request->validate(['monthly_minor' => ['present', 'nullable', 'integer', 'min:0', 'max:'.self::MAX_MINOR]])['monthly_minor'];
        $this->client($id);
        $costs = DB::table('company_client_costs');
        $before = (clone $costs)->where('client_id', $id)->value('monthly_minor');
        if ($minor === null) {
            $costs->where('client_id', $id)->delete();
        } else {
            $costs->updateOrInsert(['client_id' => $id], ['monthly_minor' => $minor, 'updated_at' => DB::raw('now()')]);
        }

        return $this->done('company.client_cost', $id, ['monthly_minor' => $minor], ['monthly_minor' => $before]);
    }

    // ── Work ─────────────────────────────────────────────────────────────────

    /** One task, or the same task for each of several clients. */
    public function storeTask(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->text($request->validate([
            'title' => ['required', 'string', 'max:200'],
            'scope' => ['present', 'nullable', Rule::in(CompanyDesk::SCOPES)],
            'due_on' => ['required', 'date_format:Y-m-d'],
            'member_id' => ['sometimes', 'nullable', 'uuid'],
            'client_ids' => ['sometimes', 'array', 'min:1', 'max:200'],
            'client_ids.*' => ['uuid', 'distinct'],
        ]), 'title');
        $clients = $data['client_ids'] ?? [null];
        unset($data['client_ids']);
        $this->activeMember($data['member_id'] ?? null);
        if ($clients !== [null] && DB::table('academies')->whereIn('id', $clients)->count() !== count($clients)) {
            abort(404, 'Client not found.');
        }
        DB::table('company_tasks')->insert(array_map(
            fn (?string $client): array => $data + ['client_id' => $client, 'created_by_name' => $request->user()?->full_name],
            $clients,
        ));

        return $this->done('company.task_added', null, ['title' => $data['title'], 'count' => count($clients)]);
    }

    public function updateTask(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $done = $request->validate(['done' => ['required', 'boolean']])['done'];
        $task = $this->row('company_tasks', $id);
        DB::table('company_tasks')->where('id', $id)->update(['done_at' => $done ? DB::raw('now()') : null]);

        return $this->done($done ? 'company.task_done' : 'company.task_reopened', $id, ['title' => $task->title]);
    }

    /** Put an item of today's list off to a day, take it back, or give it to somebody. */
    public function mark(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $request->validate([
            'item' => ['required', 'string', 'max:160', 'regex:/^[a-z_]+:[A-Za-z0-9:_\-]{1,120}$/'],
            'put_off_to' => ['sometimes', 'nullable', 'date_format:Y-m-d', 'after:'.CompanyDesk::today()->toDateString()],
            'reason' => ['required_with:put_off_to', 'nullable', 'string', 'max:300'],
            'member_id' => ['sometimes', 'nullable', 'uuid'],
        ]);
        if (array_key_exists('member_id', $data)) {
            $this->activeMember($data['member_id']);
        }
        if (array_key_exists('put_off_to', $data) && $data['put_off_to'] === null) {
            $data['reason'] = null;
        }
        $item = $data['item'];
        unset($data['item']);
        // A task written for a later day has no other reason to wait, so bringing it back moves its day.
        if (array_key_exists('put_off_to', $data) && $data['put_off_to'] === null && preg_match('/^task:([0-9a-f-]{36})$/', $item, $task) === 1) {
            $today = CompanyDesk::today()->toDateString();
            DB::table('company_tasks')->where('id', $task[1])->where('due_on', '>', $today)->update(['due_on' => $today]);
        }
        DB::table('company_work_marks')->updateOrInsert(['item' => $item], $data + ['updated_at' => DB::raw('now()')]);

        return $this->done('company.work_marked', null, ['item' => $item] + $data);
    }

    // ── The how-to notes ─────────────────────────────────────────────────────

    public function storeGuide(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $this->guide($request);
        $id = (string) DB::table('company_guides')->insertGetId($data);

        return $this->done('company.guide_added', $id, ['title' => $data['title']]);
    }

    public function updateGuide(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->row('company_guides', $id);
        $data = $this->guide($request);
        DB::table('company_guides')->where('id', $id)->update($data + ['updated_at' => DB::raw('now()')]);

        return $this->done('company.guide_changed', $id, ['title' => $data['title']]);
    }

    public function destroyGuide(string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $guide = $this->row('company_guides', $id);
        DB::table('company_guides')->where('id', $id)->delete();

        return $this->done('company.guide_removed', $id, [], ['title' => $guide->title]);
    }

    // ── Inside ───────────────────────────────────────────────────────────────

    /** @return array{title: string, body: string} */
    private function guide(Request $request): array
    {
        return $this->text($request->validate([
            'title' => ['required', 'string', 'max:160'],
            'body' => ['required', 'string', 'max:8000'],
        ]), 'title', 'body');
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function text(array $data, string ...$fields): array
    {
        foreach ($fields as $field) {
            if (isset($data[$field])) {
                $data[$field] = trim((string) $data[$field]);
            }
        }

        return $data;
    }

    private function month(string $month): CarbonImmutable
    {
        return CarbonImmutable::createFromFormat('!Y-m', $month, 'Africa/Cairo');
    }

    private function row(string $table, string $id): object
    {
        return DB::table($table)->where('id', $id)->first() ?? abort(404);
    }

    private function client(string $id): void
    {
        if (! DB::table('academies')->where('id', $id)->exists()) {
            abort(404, 'Client not found.');
        }
    }

    private function activeMember(?string $id): void
    {
        if ($id !== null && ! DB::table('company_members')->where('id', $id)->where('active', true)->exists()) {
            throw ValidationException::withMessages(['member_id' => 'Pick somebody who works here now.']);
        }
    }

    private function refuseTakenName(string $name, ?string $except = null): void
    {
        $taken = DB::table('company_members')->whereRaw('lower(btrim(name)) = lower(?)', [$name])
            ->when($except !== null, fn ($q) => $q->where('id', '<>', $except))->exists();
        if ($taken) {
            throw ValidationException::withMessages(['name' => 'Somebody here already has this name.']);
        }
    }

    /**
     * @param  array<string, mixed>  $after
     * @param  array<string, mixed>|null  $before
     */
    private function done(string $action, ?string $id, array $after, ?array $before = null): JsonResponse
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, 'company', $id, null, $ctx->userId, $ctx->role, after: $after, before: $before);

        return response()->json($this->desk->read());
    }
}
