<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Domain\LessonPolicy;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Settings → "سياسة الحصص": the academy's own answer to what an absence or a cancellation costs the
 * student and pays the teacher ({@see LessonPolicy}). The owner's choice (settings.manage), off
 * until they switch it on. A centre charges by its own subscriptions and cannot pick it.
 */
final class LessonPolicyController extends Controller
{
    /** GET /api/academy/lesson-policy */
    public function show(): JsonResponse
    {
        Gate::authorize('settings.manage');

        return response()->json(LessonPolicy::stored($this->academyId()));
    }

    /** PUT /api/academy/lesson-policy { enabled, rules: { STATUS: { student, teacher } } } */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $academyId = $this->academyId();

        $shape = ['enabled' => ['required', 'boolean'], 'rules' => ['sometimes', 'array']];
        foreach (LessonPolicy::STATUSES as $status) {
            $shape["rules.{$status}.student"] = ['sometimes', 'boolean'];
            $shape["rules.{$status}.teacher"] = ['sometimes', 'integer', Rule::in(LessonPolicy::TEACHER_PERCENTS)];
        }
        $data = $request->validate($shape);

        if ($data['enabled'] && Entitlement::hasCapability($academyId, 'centre')) {
            throw ValidationException::withMessages(['enabled' => [
                'A centre charges by its own subscriptions. / السنتر بيحاسب باشتراكاته الخاصة.',
            ]]);
        }

        $before = LessonPolicy::stored($academyId);
        // A row left out keeps what was saved, so a client may send only the one it changed.
        $after = [
            'enabled' => (bool) $data['enabled'],
            'rules' => LessonPolicy::normalize($data['rules'] ?? [], $before['rules']),
        ];

        DB::table('academy_settings')->updateOrInsert(
            ['academy_id' => $academyId],
            ['lesson_policy' => json_encode($after), 'updated_at' => now()],
        );

        $ctx = app(AuthContext::class);
        Audit::log('academy.lesson_policy_updated', 'academy', $academyId, $academyId, $ctx->userId, $ctx->role,
            after: $after, before: $before);

        return response()->json(LessonPolicy::stored($academyId));
    }

    private function academyId(): string
    {
        $academyId = app(AuthContext::class)->academyId;
        if ($academyId === null) {
            abort(403, 'Enter an academy to manage its settings.');
        }

        return $academyId;
    }
}
