<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Models\Learner;
use App\Services\Lms\Capacity;
use App\Services\Lms\LearnerDevices;
use App\Services\Lms\LmsMail;
use App\Services\Lms\SiteStanding;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\TransientToken;

/**
 * Learner auth on the LMS public site (docs/lms/02). Bearer-token auth (Sanctum), NOT the staff SPA
 * session — the token is minted here and the learner site sends it as `Authorization: Bearer`. Every
 * action is already scoped to the subdomain's academy by ResolveAcademyContext, so registration and
 * login look up / write learners under normal RLS.
 */
final class AuthController extends Controller
{
    use InteractsWithLearner;

    /**
     * POST /api/learn/auth/register — self-signup for this academy's course site. A lapsed site takes
     * no new learners (its existing learners still sign in, see login).
     *
     * Refusals, in this order: 422 `site_lapsed`; 422 `email_taken` (the email has an account here:
     * sign in instead); 402 `learner_limit_reached` (the site is full). The duplicate comes before
     * the seat count on purpose: someone who already holds a seat is not asking for one.
     */
    public function register(Request $request): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        SiteStanding::refuseNew();
        $data = $request->validate([
            'full_name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'max:255'],
            'password' => ['required', 'string', 'min:8', 'max:255'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:32'],
        ]);

        // The site's registration lock first, then both checks under it. Taken before the duplicate
        // check as well, so two requests for the same new email cannot both find it free.
        Capacity::holdRegistrations($academyId);

        // Email is unique per academy (the DB index is the backstop; this is the friendly message).
        $exists = Learner::where('academy_id', $academyId)
            ->whereRaw('lower(email) = lower(?)', [trim($data['email'])])
            ->exists();
        if ($exists) {
            Refusal::field('email', 'email_taken', 'An account with this email already exists. Sign in instead.');
        }

        // Still under the lock, still before the write: the count and the insert cannot be split.
        Capacity::beforeRegistration($academyId);

        $learner = Learner::create([
            'academy_id' => $academyId,
            'full_name' => trim($data['full_name']),
            'email' => strtolower(trim($data['email'])),
            'password' => $data['password'],
            'phone' => $data['phone'] ?? null,
            'status' => 'ACTIVE',
            'last_login_at' => now(),
        ]);

        app(LmsMail::class)->learner($academyId, (string) $learner->email, 'welcome', ['name' => (string) $learner->full_name], ['path' => '/courses']);

        return response()->json($this->authPayload($learner, $request), 201);
    }

    /**
     * POST /api/learn/auth/login. 422 `invalid_credentials` for an unknown email and a wrong
     * password alike; 422 `account_blocked` only once the password is right.
     */
    public function login(Request $request): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $learner = Learner::where('academy_id', $academyId)
            ->whereRaw('lower(email) = lower(?)', [$data['email']])
            ->first();
        if ($learner === null || ! Hash::check($data['password'], $learner->password)) {
            Refusal::field('email', 'invalid_credentials', 'Wrong email or password.');
        }
        if ((string) $learner->status !== 'ACTIVE') {
            Refusal::field('email', 'account_blocked', 'This account is blocked. Contact the academy.');
        }

        $learner->forceFill(['last_login_at' => now()])->save();

        return response()->json($this->authPayload($learner, $request));
    }

    /** GET /api/learn/me — the signed-in learner + the course ids they are enrolled in. */
    public function me(): JsonResponse
    {
        $learner = $this->learner();

        $enrolled = DB::table('enrollments')
            ->where('learner_id', $learner->getKey())
            ->where('status', 'ACTIVE')
            ->pluck('course_id')
            ->map('strval')
            ->all();

        return response()->json([
            'learner' => $this->presentLearner($learner),
            'enrolled_course_ids' => $enrolled,
        ]);
    }

    /** POST /api/learn/auth/logout — revoke the current bearer token. */
    public function logout(Request $request): JsonResponse
    {
        $token = $request->user('learner')?->currentAccessToken();
        if ($token !== null && ! $token instanceof TransientToken) {
            $token->delete();
        }

        return response()->json(['ok' => true]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** @return array{token: string, learner: array<string,mixed>} */
    private function authPayload(Learner $learner, Request $request): array
    {
        return [
            // A fresh token per login/registration; the learner site stores it and sends it as Bearer.
            'token' => app(LearnerDevices::class)->signIn($learner, $request),
            'learner' => $this->presentLearner($learner),
        ];
    }

    /** @return array<string,mixed> */
    private function presentLearner(Learner $learner): array
    {
        return [
            'id' => (string) $learner->getKey(),
            'full_name' => $learner->full_name,
            'email' => $learner->email,
            'phone' => $learner->phone,
        ];
    }
}
