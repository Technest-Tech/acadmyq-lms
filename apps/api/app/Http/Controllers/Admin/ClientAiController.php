<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\Ai\AcademyAssistant;
use App\Services\Ai\AiBudget;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\Tenancy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;

/**
 * Super Admin → client → AI: which Claude model the client is on, what it may spend in a month, and
 * what it has spent. THE one writer of `ai_settings`. Super-Admin-only; every read and write runs
 * inside the target academy's tenant context; every write is audited.
 *
 * Switching the assistant itself on or off for a client is the `ai.assistant` checkbox on the
 * client's Features card, like every other opt-in.
 */
final class ClientAiController extends Controller
{
    public function __construct(private readonly AiBudget $budget) {}

    /** GET /admin/clients/{id}/ai */
    public function show(string $id): JsonResponse
    {
        Gate::authorize('academy.read');
        $this->assertAcademyExists($id);

        return response()->json($this->state($id));
    }

    /** PUT /admin/clients/{id}/ai {model, monthly_cap_cents, on_cap} */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'model' => ['required', 'string', Rule::in(array_keys((array) config('ai.models')))],
            'monthly_cap_cents' => ['required', 'integer', 'min:0', 'max:100000'],
            'on_cap' => ['required', Rule::in(['downgrade', 'stop'])],
        ]);
        $ctx = app(AuthContext::class);

        $before = $this->inAcademy($id, fn () => $this->budget->settings($id));
        $this->inAcademy($id, fn () => DB::table('ai_settings')->updateOrInsert(['academy_id' => $id], [
            'model' => $data['model'],
            'monthly_cap_cents' => (int) $data['monthly_cap_cents'],
            'on_cap' => $data['on_cap'],
            'updated_by' => $ctx->userId,
            'updated_at' => DB::raw('now()'),
        ]));

        Audit::log('ai.settings_changed', 'academy', $id, $id, $ctx->userId, $ctx->role,
            before: ['model' => $before['model'], 'monthly_cap_cents' => $before['cap_cents'], 'on_cap' => $before['on_cap']],
            after: ['model' => $data['model'], 'monthly_cap_cents' => (int) $data['monthly_cap_cents'], 'on_cap' => $data['on_cap']],
        );

        return response()->json($this->state($id));
    }

    /** GET /admin/ai/usage — every client's spend this month, dearest first. */
    public function usage(): JsonResponse
    {
        Gate::authorize('academy.read');

        $since = AiBudget::monthStart()->format('Y-m-d H:i:sP');
        $rows = DB::select(
            'select s.academy_id, a.name, s.cost_micros, s.calls
               from app.ai_spend_by_academy(?::timestamptz) s
               join academies a on a.id = s.academy_id
              order by s.cost_micros desc',
            [$since],
        );

        return response()->json([
            'month' => AiBudget::monthStart()->format('Y-m'),
            'total_micros' => array_sum(array_map(fn (object $r): int => (int) $r->cost_micros, $rows)),
            'clients' => array_map(fn (object $r): array => [
                'academy_id' => (string) $r->academy_id,
                'name' => (string) $r->name,
                'cost_micros' => (int) $r->cost_micros,
                'calls' => (int) $r->calls,
            ], $rows),
        ]);
    }

    /** @return array<string, mixed> */
    private function state(string $id): array
    {
        return $this->inAcademy($id, function () use ($id): array {
            $standing = $this->budget->standing($id);
            $since = AiBudget::monthStart()->format('Y-m-d H:i:sP');
            $questions = DB::table('ai_assistant_turns')->where('academy_id', $id)->where('created_at', '>=', $since);

            return [
                'enabled' => Entitlement::hasCapability($id, AcademyAssistant::CAPABILITY),
                'settings' => $this->budget->settings($id),
                'models' => collect((array) config('ai.models'))->map(fn (array $m, string $key): array => [
                    'id' => $key, 'label' => $m['label'], 'input' => $m['input'], 'output' => $m['output'],
                ])->values()->all(),
                'downgrade_at_percent' => (int) round(((float) config('ai.downgrade_at', 0.8)) * 100),
                'month' => [
                    'label' => AiBudget::monthStart()->format('Y-m'),
                    'state' => $standing['state'],
                    'answering_model' => $standing['model'],
                    'spent_micros' => $standing['spent_micros'],
                    'cap_micros' => $standing['cap_micros'],
                    'questions' => (clone $questions)->count(),
                    'people' => (clone $questions)->distinct()->count('user_id'),
                    'calls' => DB::table('ai_usage')->where('academy_id', $id)->where('created_at', '>=', $since)->count(),
                ],
            ];
        });
    }

    private function assertAcademyExists(string $id): void
    {
        if (DB::table('academies')->where('id', $id)->doesntExist()) {
            abort(404, 'Client not found.');
        }
    }

    /** Run a closure inside the target client's tenant context (mirrors ClientPaymentController). */
    private function inAcademy(string $academyId, callable $fn): mixed
    {
        $ctx = app(AuthContext::class);

        return Tenancy::withContext(new AuthContext(
            userId: $ctx->userId,
            academyId: $academyId,
            role: 'SUPER_ADMIN',
            permissions: $ctx->permissions,
        ), $fn);
    }
}
