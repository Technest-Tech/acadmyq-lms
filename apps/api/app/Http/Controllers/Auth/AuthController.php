<?php

declare(strict_types=1);

namespace App\Http\Controllers\Auth;

use App\Domain\LessonPolicy;
use App\Http\Controllers\Controller;
use App\Services\Lms\SiteStanding;
use App\Services\PlatformAccounts;
use App\Support\AcademyLevelLabel;
use App\Support\AcademyProfile;
use App\Support\AcademySettings;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LmsSite;
use App\Support\LoginAttempts;
use App\Support\OnlineLessons;
use App\Support\PermissionResolver;
use App\Support\Subdomain;
use App\Support\Tenancy;
use App\Support\WebTrialAccess;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Password;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Sanctum SPA session auth (Sprint 2 §2, §8). Login is public and runs OUTSIDE the tenant
 * context (the user is not yet known); it relies on the RlsBypassUserProvider to find the
 * user under RLS. Everything else here runs inside the authenticated group, so the
 * per-request AuthContext + GUCs are already set.
 */
final class AuthController extends Controller
{
    /**
     * POST /api/auth/login (public) — Auth::attempt, regenerate session, audit auth.login.
     *
     * The client door the attempt came through (`<handle>.<root>`) binds the session to that
     * client's own people. It is read from the request's own Origin/Referer host, falling back to
     * an optional posted `subdomain` — see `door()`. Neither ⇒ the platform login, unchanged.
     */
    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
            // The client's own sign-in door (`<handle>.<root>`) posts its handle; the platform
            // login (app.<root>) omits it. See $belongsTo below for what it buys.
            'subdomain' => ['sometimes', 'nullable', 'string', 'max:63', 'regex:/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i'],
        ]);
        $credentials = ['email' => $data['email'], 'password' => $data['password']];

        // Too many wrong passwords: wait, whatever the next one is. Says nothing about the account.
        $visitor = (string) $request->ip();
        if (($wait = LoginAttempts::wait($data['email'], $visitor)) !== null) {
            return response()
                ->json(['message' => 'Too many sign-in attempts.', 'code' => 'too_many_attempts', 'retry_after' => $wait], 429)
                ->header('Retry-After', (string) $wait);
        }

        // Fail closed on bad credentials: no session, no context (TC-2.2 / AC-2.13).
        if (! Auth::guard('web')->attempt($credentials)) {
            LoginAttempts::failed($visitor);

            throw ValidationException::withMessages([
                'email' => ['These credentials do not match our records.'],
            ]);
        }

        LoginAttempts::clear($data['email'], $visitor);
        $user = Auth::guard('web')->user();

        // Inactive accounts may not establish a session (fail closed, §4.1 step 3).
        if (! $user->is_active) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            return response()->json(['message' => 'These credentials do not match our records.'], 403);
        }

        [$role, $academyId] = $this->primaryRole($user->getKey());

        // A valid password with no role behind it is not a session: the tenant middleware would
        // 401 every request anyway ("No role assigned"), so refuse here with a reason instead of
        // handing out a cookie that bounces straight back to this form.
        if ($role === null) {
            return $this->refuse($request, 'No role is assigned to this account.', 'no_role');
        }

        // A SUSPENDED academy blocks its owner/teacher logins; data is retained (AC-3.6,
        // TC-3.15). Read the status via the BYPASSRLS reader since no context is set yet.
        // SUPER_ADMIN has no home academy, so this never gates a platform admin.
        if ($role !== 'SUPER_ADMIN' && $academyId !== null && Tenancy::withContext(
            new AuthContext((string) $user->getKey(), $academyId, $role, []),
            fn () => WebTrialAccess::expired($academyId),
        )) {
            return $this->refuse($request, 'This trial has expired.', 'academy_suspended');
        }
        if ($role !== 'SUPER_ADMIN' && $academyId !== null && $this->academyIsSuspended($academyId)) {
            // A course trainer whose plan simply ran out is told so, with the way to renew. Only the
            // owner, only here — after the password was checked, so an email alone learns nothing.
            if ($role === 'ACADEMY_OWNER' && ($lapsed = $this->planLapsed((string) $user->getKey(), $academyId)) !== null) {
                return $this->refuse($request, 'Your course platform plan has ended.', 'plan_lapsed', $lapsed);
            }

            return $this->refuse($request, 'This academy is suspended.', 'academy_suspended');
        }

        // A custom role the academy switched off. Its holder is told so, rather than signed in to
        // an empty panel (the middleware would drop the session on the next request regardless).
        if (PermissionResolver::isCustom($role) && ! PermissionResolver::isActive($role)) {
            return $this->refuse($request, 'Your role has been deactivated. Contact your academy.', 'role_inactive');
        }

        // A client's own address is a door for that client's people only: signing in at
        // `<handle>.<root>` must never establish a session for a user of another academy, however
        // valid their password is. Rejected with the SAME neutral message as a wrong password, so
        // the door never becomes an oracle for "does this person work at that academy?".
        // A SUPER_ADMIN belongs to no academy and is deliberately exempt — the platform admin can
        // sign in anywhere. An unknown handle matches nobody and therefore rejects everybody.
        if ($role !== 'SUPER_ADMIN' && ! $this->belongsTo($academyId, $this->door($request, $data))) {
            Auth::guard('web')->logout();
            $request->session()->invalidate();
            $request->session()->regenerateToken();

            throw ValidationException::withMessages([
                'email' => ['These credentials do not match our records.'],
            ]);
        }

        $request->session()->regenerate();
        // A sign-in always starts on the platform: regenerate() keeps the session's data, so an
        // academy a Super Admin entered earlier in this browser would otherwise still be "entered".
        $request->session()->forget('entered_academy_id');

        // Stamp + audit the login. Both touch the RLS users/audit tables with no tenant
        // context, so the last-login write goes through the BYPASSRLS function.
        DB::statement('select app.auth_touch_last_login(?::uuid)', [$user->getKey()]);

        Audit::log('auth.login', 'user', (string) $user->getKey(), $academyId, (string) $user->getKey(), $role);

        return response()->json(['role' => $role, 'academyId' => $academyId]);
    }

    /** POST /api/auth/logout (auth) — invalidate session, audit auth.logout. */
    public function logout(Request $request): JsonResponse
    {
        $user = $request->user();
        $ctx = app(AuthContext::class);

        Audit::log('auth.logout', 'user', (string) $user->getKey(), $ctx->academyId, $ctx->userId, $ctx->role);

        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->json(['ok' => true]);
    }

    /**
     * GET /api/auth/me (auth) — resolved identity, role, academy, permissions, locale, and the
     * academy's plan capabilities.
     *
     * `capabilities` ships with the session on purpose. The web shell needs both the permission set
     * and the plan capabilities before it can paint a single nav item, and fetching them separately
     * made that a waterfall — /auth/me, then /entitlements, with the chrome held back behind both.
     * They resolve from the same request context, so there is no reason to pay two round-trips.
     * `null` (not `[]`) means "no academy scope" — a platform Super Admin has no plan to resolve,
     * which is a different thing from an academy whose plan grants nothing.
     *
     * GET /api/entitlements remains the full payload (limits, usage, add-ons, modules) for the
     * screens that need more than the capability list.
     */
    public function me(Request $request): JsonResponse
    {
        $user = $request->user();
        $ctx = app(AuthContext::class);

        return response()->json([
            'user' => [
                'id' => (string) $user->getKey(),
                'fullName' => $user->full_name,
                'email' => $user->email,
            ],
            'role' => $ctx->role,
            // A custom role's human name (its code is an opaque `CR_…` token). Null for system
            // roles, whose labels the web owns. Read under the caller's own tenant context.
            'roleName' => PermissionResolver::isCustom($ctx->role)
                ? DB::table('academy_roles')->where('code', $ctx->role)->value('name')
                : null,
            'academyId' => $ctx->academyId,
            'permissions' => $ctx->permissions,
            'locale' => $user->preferred_locale,
            'capabilities' => $ctx->academyId === null
                ? null
                : Entitlement::resolve($ctx->academyId)['capabilities'],
            'academy' => $this->academyIdentity($ctx->academyId),
            // The server's own clock. A device whose clock was set by hand is an hour out on every
            // "now" and "today" it works out; the web measures the gap against this.
            'serverTime' => now()->utc()->toIso8601String(),
        ]);
    }

    /**
     * Who the panel belongs to — name and logo — travelling with the session for the same reason
     * `capabilities` does: the shell paints its sidebar brand before anything else, and a second
     * round-trip for two strings would show the platform's mark first and swap it a beat later.
     *
     * `null` for a platform Super Admin: they have no academy, so the chrome keeps the platform's
     * own identity. Readable under the caller's own context (academies_select is
     * `id = app.current_academy_id()`), so this can only ever describe the caller's academy.
     *
     * @return array{name: string, displayName: string, logoUrl: ?string, country: ?string, defaultCurrency: string, subdomain: ?string, publicOrigin: string}|null
     */
    private function academyIdentity(?string $academyId): ?array
    {
        if ($academyId === null) {
            return null;
        }

        $academy = DB::table('academies')
            ->where('id', $academyId)
            ->first(['name', 'brand_display_name', 'brand_logo_url', 'subdomain', 'country', 'default_currency', 'level_label', 'levels_enabled', 'timezone']);

        if ($academy === null) {
            return null;
        }

        $name = (string) ($academy->name ?? '');
        $display = trim((string) ($academy->brand_display_name ?? ''));
        $logo = trim((string) ($academy->brand_logo_url ?? ''));

        return [
            'name' => $name,
            'displayName' => $display !== '' ? $display : $name,
            'logoUrl' => $logo !== '' ? $logo : null,
            // The defaults every new-person form opens on — the country (and its dial code) and the
            // currency — so nothing is typed twice per student.
            'country' => ($academy->country ?? null) ?: null,
            'defaultCurrency' => (string) ($academy->default_currency ?? ''),
            // The ONE clock every lesson time is shown and typed on, whatever the device is set to.
            'timezone' => (string) ($academy->timezone ?? 'UTC'),
            // Settings → Controls: teachers write the lesson report before recording attendance.
            // The API enforces it; the web only uses it to hold the save button until there is one.
            'teacherReportRequired' => AcademySettings::forAcademy($academyId)['teacher_report_required'],
            // Settings → سياسة الحصص: the academy's own answer to what an absence or a cancellation
            // costs and pays, or null when it has none. The web offers the two absence outcomes
            // and opens the billing questions on these answers; the API applies them regardless.
            'lessonPolicy' => LessonPolicy::rules($academyId),
            // The academy's own handle, so the shell can tell whether the host the browser is on is
            // this academy's address. One session covers every `*.<root>` host, so without it a
            // signed-in user can sit on another client's subdomain looking at their OWN data under
            // someone else's name and logo, with nothing anywhere saying so.
            'subdomain' => ($academy->subdomain ?? null) ?: null,
            // Where links we hand to the academy's payers point (custom domain → subdomain →
            // platform), so a copied invoice link carries the academy's address, not the tab's.
            'publicOrigin' => AcademyUrl::origin($academyId),
            // Which kind of school this is (App\Support\AcademyProfile) — the shell shapes its
            // sidebar, dashboard and wording on it. QURAN unless the type says CENTRE.
            'profile' => AcademyProfile::forAcademy($academyId),
            // What the classification is called — LEVEL, GRADE or YEAR (null has always read as
            // LEVEL): every label naming it on the web reads through lib/levels.ts.
            'levelLabel' => AcademyLevelLabel::of($academy->level_label ?? null),
            // Does the academy keep a levels list? A centre always does; anyone else once they switch
            // it on in Settings → Levels. The student form's level picker hangs on it.
            'levelsEnabled' => (bool) ($academy->levels_enabled ?? false) || Entitlement::hasCapability($academyId, 'centre'),
            // Does it teach online (the setting, else worked out)? A centre's Enter button, teacher
            // meeting link and Punctuality tab hang on it; nobody else's screens read it.
            'onlineLessons' => OnlineLessons::forAcademy($academyId),
        ];
    }

    /** PATCH /api/auth/locale (auth) — persist preferred_locale; report layout direction. */
    public function setLocale(Request $request): JsonResponse
    {
        $data = $request->validate([
            'locale' => ['required', Rule::in(['ar', 'en'])],
        ]);

        $user = $request->user();
        DB::table('users')->where('id', $user->getKey())->update(['preferred_locale' => $data['locale']]);

        return response()->json([
            'locale' => $data['locale'],
            'dir' => $data['locale'] === 'ar' ? 'rtl' : 'ltr',
        ]);
    }

    /**
     * The user's primary (role, academy) at login time — read via the BYPASSRLS function since no
     * context is set yet. SUPER_ADMIN wins when present; otherwise the oldest assignment, exactly
     * as TenantContextMiddleware resolves it on every later request. A user with no assignment at
     * all yields a null role — never a default one.
     *
     * @return array{0: ?string, 1: ?string}
     */
    private function primaryRole(string $userId): array
    {
        $roles = DB::select('select role, academy_id from app.auth_user_roles(?::uuid)', [$userId]);
        $super = collect($roles)->firstWhere('role', 'SUPER_ADMIN');

        if ($super !== null) {
            return ['SUPER_ADMIN', null];
        }

        $first = $roles[0] ?? null;
        if ($first === null) {
            return [null, null];
        }

        return [
            (string) $first->role,
            isset($first->academy_id) && $first->academy_id !== null ? (string) $first->academy_id : null,
        ];
    }

    /**
     * Turn a just-authenticated attempt away: tear the session down and answer 403 with a machine
     * `code` the sign-in screen can translate (the account exists, so there is nothing to hide —
     * unlike a wrong password, which stays deliberately neutral).
     *
     * @param  array<string,mixed>  $extra
     */
    private function refuse(Request $request, string $message, string $code, array $extra = []): JsonResponse
    {
        Auth::guard('web')->logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return response()->json(['message' => $message, 'code' => $code] + $extra, 403);
    }

    /**
     * For the owner of a suspended academy: did its course platform stop by its own lifecycle (a
     * trial ran out, the plan was paused for payment) rather than by a Super Admin's decision?
     * Then the answer carries the way back: the academy's pay link when it has an account with us,
     * or null, and the sign-in screen says "contact us to renew" instead.
     *
     * Reads only, inside the academy's own context: nothing is created for a sign-in attempt.
     *
     * @return array{pay_url: ?string}|null
     */
    private function planLapsed(string $userId, string $academyId): ?array
    {
        return Tenancy::withContext(
            new AuthContext($userId, $academyId, 'ACADEMY_OWNER', []),
            function () use ($academyId): ?array {
                if (SiteStanding::lapsedSince($academyId) === null) {
                    return null;
                }

                $raw = DB::selectOne('select app.my_account_dues() as d')->d ?? null;
                $account = is_string($raw) ? json_decode($raw, true) : null;
                $token = is_array($account) ? trim((string) ($account['pay_token'] ?? '')) : '';

                return ['pay_url' => $token === '' ? null : app(PlatformAccounts::class)->payUrl($token)];
            },
        );
    }

    /**
     * POST /api/auth/forgot-password (public, throttled) — email a reset link.
     *
     * Always 202, whatever the email: this form must never confirm whether an address has an
     * account. The link is built by ResetPassword::createUrlUsing (AuthServiceProvider) and lands on
     * the web's /reset-password page; the broker's own 60-second throttle stops a burst of mails.
     */
    public function forgotPassword(Request $request): JsonResponse
    {
        $data = $request->validate(['email' => ['required', 'email', 'max:255']]);

        try {
            Password::broker()->sendResetLink(['email' => strtolower($data['email'])]);
        } catch (Throwable $e) {
            // Mail transport trouble must not become an oracle either; log it and answer the same.
            Log::warning('forgot-password: could not send reset link', ['error' => $e->getMessage()]);
        }

        return response()->json(['ok' => true], 202);
    }

    /**
     * POST /api/auth/reset-password (public, throttled) — consume a reset token and set a new
     * password. The write goes through the BYPASSRLS setter: nobody is signed in, so there is no
     * tenant context under which a plain UPDATE on `users` could succeed.
     */
    public function resetPassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:255'],
            'token' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'max:255'],
        ]);

        $status = Password::broker()->reset(
            ['email' => strtolower($data['email']), 'token' => $data['token'], 'password' => $data['password']],
            function (object $user, string $password): void {
                DB::statement('select app.auth_set_password(?::uuid, ?)', [(string) $user->getKey(), Hash::make($password)]);
                Audit::log('auth.password_reset', 'user', (string) $user->getKey(), $user->academy_id, (string) $user->getKey(), null);
            },
        );

        if ($status !== Password::PASSWORD_RESET) {
            throw ValidationException::withMessages([
                'token' => ['This reset link is invalid or has expired. Request a new one.'],
            ]);
        }

        // Whoever ran out of tries and then chose a new password signs in with it now, not later.
        LoginAttempts::clear($data['email'], (string) $request->ip());

        return response()->json(['ok' => true]);
    }

    /**
     * POST /api/auth/password (auth) — the signed-in user changes their OWN password. The current
     * one is required, so a walked-away session cannot be turned into a permanent takeover.
     */
    public function changePassword(Request $request): JsonResponse
    {
        $data = $request->validate([
            'current_password' => ['required', 'string'],
            'password' => ['required', 'string', 'min:8', 'max:255', 'different:current_password'],
        ]);

        $user = $request->user();
        // Check against the STORED hash, read fresh through the identity bypass: the request's
        // user model is whatever the guard hydrated (a test double, a stale row), not necessarily
        // the password column.
        $hash = (string) (DB::selectOne('select password from app.auth_find_by_id(?::uuid)', [(string) $user->getKey()])->password ?? '');
        if ($hash === '' || ! Hash::check($data['current_password'], $hash)) {
            throw ValidationException::withMessages([
                'current_password' => ['The current password is incorrect.'],
            ]);
        }

        DB::statement('select app.auth_set_password(?::uuid, ?)', [(string) $user->getKey(), Hash::make($data['password'])]);

        $ctx = app(AuthContext::class);
        Audit::log('auth.password_changed', 'user', (string) $user->getKey(), $ctx->academyId, $ctx->userId, $ctx->role);

        return response()->json(['ok' => true]);
    }

    /**
     * Which client's door this attempt came through.
     *
     * The HOST is the authority, not the request body. The branded page posts its own handle, but a
     * posted field is only ever as binding as the caller chooses to make it: omitting `subdomain`
     * used to skip the tenant check entirely, so the door's one rule could be waived by the very
     * request it was meant to constrain. The browser sets Origin (and Referer) on this POST and a
     * page cannot forge either, so a sign-in made ON a client host is bound to that client whatever
     * the body says.
     *
     * The body remains the fallback for a caller with no origin header at all, which keeps the
     * platform door (`app.<root>`, no handle anywhere) working exactly as before. Note that this
     * binding is a door policy, not a security boundary: one session cookie covers every host under
     * the root, so what it buys is that a client's address only ever admits that client's people —
     * not that a host is an isolation boundary.
     *
     * @param  array<string,mixed>  $data  the validated request body
     */
    private function door(Request $request, array $data): ?string
    {
        foreach (['Origin', 'Referer'] as $header) {
            $value = (string) $request->headers->get($header, '');
            if ($value === '') {
                continue;
            }

            $handle = LmsSite::handleFromHost((string) (parse_url($value, PHP_URL_HOST) ?: ''));
            if ($handle !== null) {
                return $handle;
            }
        }

        return Subdomain::normalize($data['subdomain'] ?? null);
    }

    /**
     * Is this user's academy the one that owns the sign-in handle they used? No handle (the platform
     * login) ⇒ always true; the tenant check exists only for the per-client door. Resolved with no
     * context via the same BYPASSRLS subdomain reader the public site uses.
     */
    private function belongsTo(?string $academyId, ?string $subdomain): bool
    {
        $handle = trim((string) $subdomain);
        if ($handle === '') {
            return true;
        }

        $owner = DB::selectOne('select app.lms_academy_by_subdomain(?) as id', [$handle])->id ?? null;

        return $owner !== null && $academyId !== null && (string) $owner === $academyId;
    }

    /** Is the academy SUSPENDED? Read with no context via the BYPASSRLS status reader. */
    private function academyIsSuspended(string $academyId): bool
    {
        $status = DB::selectOne('select app.auth_academy_status(?::uuid) as s', [$academyId])->s;

        return $status === 'SUSPENDED';
    }
}
