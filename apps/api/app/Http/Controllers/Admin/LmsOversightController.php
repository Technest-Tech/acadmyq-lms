<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\ClientTrash;
use App\Services\Lms\Capacity;
use App\Services\ModuleBilling;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\CustomDomain;
use App\Support\Entitlement;
use App\Support\FeatureCatalog;
use App\Support\Lms\LinkOversight;
use App\Support\Lms\PeriodOversight;
use App\Support\Lms\StorageOversight;
use App\Support\LmsMedia;
use App\Support\LmsSite;
use App\Support\Subdomain;
use App\Support\SubscriptionStanding;
use App\Support\Tenancy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;

/**
 * Super Admin LMS oversight (docs/lms) — the course-platform counterpart of VideoOversightController.
 * Every route is gated by `platform.manage`, and every cross-tenant READ goes through the audited
 * SECURITY DEFINER hatches (`app.admin_lms_stats()`, `app.admin_lms_academy()`, `app.admin_lms_audit()`)
 * — never an RLS-bypassing ad-hoc query, which under a Super Admin's contextless RLS would simply
 * return nothing.
 *
 * Reads:
 *   - usage()    — the LMS client roster: catalogue, learners, enrolments, redemption, storage vs cap.
 *   - links()    — each platform's own address and whether its payment gateway takes money.
 *   - academy()  — one client's detail: subscription state, effective caps, courses, learners, activity.
 *   - activity() — the platform-wide LMS activity feed.
 *
 * Writes (the per-client control surface). Deliberately DISJOINT from /admin/clients, which stays the
 * sole place a module subscription is started, paused, trialled or ended (R4, one writer per fact).
 * What lives here is what only makes sense in LMS terms:
 *   - setLimits()       — raise/lower this client's course/learner/storage caps without minting a
 *                         bespoke plan (writes the LMS sub's `overrides.limits` via ModuleBilling).
 *   - setSales()        — stop or resume new sales on the client's course site.
 *   - setSubdomain()    — the public course-site handle; Super-Admin-write, owner-read by design.
 *   - setCourseStatus() — publish / unpublish / archive a client's course (content moderation).
 *   - setLearnerStatus()— block / unblock a learner (abuse handling).
 *
 * Each write runs in the target academy's tenant context so its RLS policies admit it, and is audited
 * under an `lms.*` action so it also surfaces in the activity feed above.
 */
final class LmsOversightController extends Controller
{
    public function __construct(private readonly ModuleBilling $billing) {}

    /** GET /api/admin/lms/usage — per-academy LMS usage + platform-wide totals. */
    public function usage(): JsonResponse
    {
        Gate::authorize('platform.manage');

        $stats = json_decode(DB::selectOne('select app.admin_lms_stats() as s')->s, true) ?: [];

        // Storage as the upload path counts it (a lapsed reservation weighs nothing), against the
        // cap the upload path enforces — so the roster says who is near or over (docs/lms/14 A11).
        $storage = StorageOversight::forRoster($stats['academies'] ?? [], app(AuthContext::class));
        // Paid until when, and who ran out without a renewal (docs/lms/v1 V1-07).
        $periods = PeriodOversight::all();
        $rows = array_map(function (array $row) use ($storage, $periods): array {
            $usage = $storage[(string) $row['academy_id']] ?? null;
            $standing = $periods[(string) $row['academy_id']]['standing'] ?? null;
            $row += [
                'period_state' => $standing['state'] ?? null,
                'period_ends_at' => $standing['ends_at'] ?? null,
                'period_ended_at' => ($standing['state'] ?? null) === 'ended' ? $standing['since'] : null,
                'billing_interval' => $standing['interval'] ?? null,
            ];

            return $usage === null ? $row : [
                ...$row,
                'storage_bytes' => $usage['used_bytes'],
                'storage_limit_bytes' => $usage['limit_bytes'],
                'storage_percent' => $usage['percent'],
                'storage_state' => $usage['state'],
                'storage_over_bytes' => $usage['over_bytes'],
            ];
        }, $stats['academies'] ?? []);
        $listed = ClientTrash::without($rows, 'academy_id');
        $states = array_count_values(array_column($listed, 'storage_state'));

        return response()->json([
            'academies' => $listed,
            'totals' => [
                ...($stats['totals'] ?? []),
                'storage_bytes' => array_sum(array_column($rows, 'storage_bytes')),
                'storage_near' => $states['near'] ?? 0,
                'storage_full' => $states['full'] ?? 0,
                'period_ended' => count(array_filter($listed, fn (array $r): bool => $r['period_state'] === 'ended')),
            ],
        ]);
    }

    /** GET /api/admin/lms/links — each course platform's own address and payment gateway, no keys. */
    public function links(): JsonResponse
    {
        Gate::authorize('platform.manage');

        return response()->json([
            'links' => ClientTrash::without(LinkOversight::all(app(AuthContext::class)), 'academy_id'),
        ]);
    }

    /**
     * GET /api/admin/lms/academies/{id} — one client's LMS detail (404 when the academy doesn't
     * exist). The public site URL is derived here rather than in SQL so it follows the same
     * LMS_SITE_ROOT_DOMAIN config the client's own dashboard uses.
     */
    public function academy(string $id): JsonResponse
    {
        Gate::authorize('platform.manage');

        $data = $this->readAcademy($id);
        if ($data === null) {
            abort(404, 'Academy not found.');
        }

        return response()->json($data);
    }

    /** GET /api/admin/lms/activity — the platform-wide LMS activity feed. */
    public function activity(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');

        $filters = $request->validate([
            'academy' => ['nullable', 'uuid'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);
        $limit = (int) ($filters['limit'] ?? 100);

        $data = json_decode(
            DB::selectOne('select app.admin_lms_audit(?::uuid, ?, ?) as a', [
                $filters['academy'] ?? null,
                $limit,
                0,
            ])->a,
            true,
        ) ?: ['rows' => [], 'total' => 0];

        return response()->json([
            'rows' => $data['rows'] ?? [],
            'total' => $data['total'] ?? 0,
            'limit' => $limit,
        ]);
    }

    /**
     * POST /api/admin/lms/academies/{id}/limits — set (or clear) this client's LMS capacity caps.
     * A blank/omitted value clears that key; an all-blank payload clears the override entirely and
     * the client falls back to its LMS plan's limits. 422 when the client has no live LMS module —
     * enabling the module belongs to the client page. A `reason` is kept in the client's activity log.
     */
    public function setLimits(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'limits' => ['present', 'nullable', 'array'],
            'limits.maxCourses' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'limits.maxLearners' => ['nullable', 'integer', 'min:0', 'max:10000000'],
            'limits.maxStorageGb' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $limits = [];
        foreach (FeatureCatalog::LMS_LIMIT_KEYS as $key) {
            $value = $data['limits'][$key] ?? null;
            if ($value !== null && $value !== '') {
                $limits[$key] = (int) $value;
            }
        }

        $before = $this->currentOverrideLimits($id);
        $sub = $this->inAcademyContext($id, fn () => $this->billing->setLimitOverrides($id, 'LMS', $limits));

        if ($sub === null) {
            return response()->json([
                'message' => 'This client has no active LMS module. Enable it on the client page first.',
                'errors' => ['limits' => ['This client has no active LMS module.']],
            ], 422);
        }

        $this->audit($id, 'lms.limits_set', 'academy', $id, after: [
            'limits' => $limits,
            'reason' => $data['reason'] ?? null,
        ], before: ['limits' => $before]);

        return response()->json(['ok' => true, ...$this->readAcademy($id) ?? []]);
    }

    /**
     * POST /api/admin/lms/academies/{id}/sales — stop, or resume, new sales on the client's course site.
     * Learners keep what they own; no new account, order, code, free join or booking starts meanwhile.
     */
    public function setSales(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'paused' => ['required', 'boolean'],
            'reason' => ['required', 'string', 'max:500'],
        ]);
        $paused = (bool) $data['paused'];

        $before = $this->inAcademyContext($id, fn () => $this->billing->salesPausedAt($id));
        if ($this->inAcademyContext($id, fn () => $this->billing->setSalesPaused($id, $paused)) === null) {
            return response()->json([
                'message' => 'This client has no active course platform.',
                'errors' => ['paused' => ['This client has no active course platform.']],
            ], 422);
        }

        $this->audit($id, $paused ? 'lms.sales_paused' : 'lms.sales_resumed', 'academy', $id,
            after: ['paused' => $paused, 'reason' => $data['reason']], before: ['paused' => $before !== null]);

        return response()->json(['ok' => true, ...$this->readAcademy($id) ?? []]);
    }

    /**
     * PUT /api/admin/lms/academies/{id}/subdomain — the client's public course-site handle. Unique
     * platform-wide and DNS-safe (same rule as the academy form); null detaches the site.
     */
    public function setSubdomain(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'subdomain' => array_merge(['present'], Subdomain::rules($id)),
        ]);

        $before = DB::table('academies')->where('id', $id)->value('subdomain');
        $subdomain = $data['subdomain'] !== null && $data['subdomain'] !== '' ? $data['subdomain'] : null;

        $this->inAcademyContext($id, function () use ($id, $subdomain): void {
            DB::table('academies')->where('id', $id)->update(['subdomain' => $subdomain, 'updated_at' => now()]);
        });

        $this->audit($id, 'lms.subdomain_set', 'academy', $id,
            after: ['subdomain' => $subdomain], before: ['subdomain' => $before]);

        return response()->json(['ok' => true, ...$this->readAcademy($id) ?? []]);
    }

    /**
     * POST /api/admin/lms/academies/{id}/courses/{courseId}/status — platform moderation of a
     * client's course. Mirrors the client's own publish rule (a published course needs a lesson, or
     * the public site gets a dead link); the course must belong to {id}, so a Super Admin can't
     * reach another client's course by guessing an id against the wrong academy.
     */
    public function setCourseStatus(Request $request, string $id, string $courseId): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'status' => ['required', Rule::in(['DRAFT', 'PUBLISHED', 'ARCHIVED'])],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        $status = $data['status'];

        $course = $this->inAcademyContext($id, fn () => Capacity::setCourseStatus($id, $courseId, $status));

        $this->audit($id, 'lms.course_moderated', 'course', $courseId,
            after: ['status' => $status, 'reason' => $data['reason'] ?? null, 'title' => $course->title],
            before: ['status' => $course->status]);

        return response()->json(['ok' => true, 'status' => $status]);
    }

    /**
     * POST /api/admin/lms/academies/{id}/learners/{learnerId}/status — block or unblock one of the
     * client's learners (abuse handling). BLOCKED stops the learner signing in to the course site.
     */
    public function setLearnerStatus(Request $request, string $id, string $learnerId): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'status' => ['required', Rule::in(['ACTIVE', 'BLOCKED'])],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $learner = $this->inAcademyContext($id, fn () => Capacity::setLearnerStatus($id, $learnerId, $data['status']));

        $this->audit($id, 'lms.learner_moderated', 'learner', $learnerId,
            after: ['status' => $data['status'], 'reason' => $data['reason'] ?? null, 'name' => $learner->full_name],
            before: ['status' => $learner->status]);

        return response()->json(['ok' => true, 'status' => $data['status']]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /**
     * The cross-tenant detail read + the derived public-site block. Returns null when the academy
     * doesn't exist (the SQL reader's own 404 signal).
     *
     * @return array<string,mixed>|null
     */
    private function readAcademy(string $id): ?array
    {
        $json = DB::selectOne('select app.admin_lms_academy(?::uuid) as d', [$id])->d;
        if ($json === null) {
            return null;
        }

        $data = json_decode($json, true);
        // What counts against the cap and what the cap is, read the way the client's own upload
        // path reads them — inside its context. The SQL reader's plain sum also holds reservations
        // nobody uploaded to, so the headline number is replaced with the counted one.
        $data['storage'] = $this->inAcademyContext($id, static fn (): array => LmsMedia::usage($id));
        $data['stats']['storage_bytes'] = $data['storage']['used_bytes'];
        // The caps in force, from the one place that decides them: the SQL reader knows the office's
        // caps and the plan's, but not the ones a trial opened from the public site carries. Those are
        // also sent apart, so the page can say which cap is the trial's and goes when it is activated.
        $data['academy']['lms_limits'] = (object) $this->inAcademyContext($id, static fn (): array => array_intersect_key(
            Entitlement::resolveFromModules($id)['limits'],
            array_flip(FeatureCatalog::limitKeysOfModule('LMS')),
        ) + (array) ($data['academy']['lms_limits'] ?? []));
        $data['academy']['lms_trial_limits'] = $this->trialLimits($id);
        $data['academy']['sales_paused_at'] = $this->inAcademyContext($id, fn (): ?string => $this->billing->salesPausedAt($id));
        // The period the client paid for, read as the trainer's dashboard reads it, the subscription
        // row that governs the module (what the renew button names) and the latest renewals.
        $data['period'] = $this->inAcademyContext($id, function () use ($id): ?array {
            $sub = $this->billing->container($id, 'LMS');

            return $sub === null ? null : [
                'module' => (string) $sub->module,
                'standing' => SubscriptionStanding::of($sub),
                'activated_at' => $sub->activated_at,
                'current_period_start' => $sub->current_period_start,
                'current_period_end' => $sub->current_period_end,
                'renewals' => DB::table('module_subscription_renewals as r')
                    ->where('r.academy_id', $id)
                    ->where('r.subscription_id', $sub->id)
                    ->orderByDesc('r.created_at')
                    ->limit(5)
                    ->get(['r.id', 'r.reference', 'r.billing_interval', 'r.previous_period_end', 'r.period_start', 'r.period_end', 'r.renewed_by', 'r.created_at'])
                    ->all(),
            ];
        });
        // `ownsRoot` reads the client's entitlement, which is tenant-scoped — resolve it inside that
        // academy's context, or a Super Admin (who has none) would read an empty subscription set
        // and mislabel every client's site link.
        $data['site'] = LmsSite::block(
            $data['academy']['subdomain'] ?? null,
            $this->inAcademyContext($id, static fn (): bool => LmsSite::ownsRoot($id)),
            // Same context rule as `ownsRoot` above, and for the same reason: `academy_domains` is
            // owner-readable, so a contextless Super Admin would see no domain and link the client
            // to the platform handle they have stopped using.
            $this->inAcademyContext($id, static fn (): ?string => CustomDomain::primaryOrigin($id, 'LMS')),
        );

        return $data;
    }

    /** 404 unless the academy exists — the writes below never leak "does this id exist?" via RLS. */
    private function assertAcademyExists(string $id): void
    {
        $exists = DB::selectOne('select app.admin_lms_academy(?::uuid) as d', [$id])->d !== null;
        if (! $exists) {
            abort(404, 'Academy not found.');
        }
    }

    /**
     * The caps this client's running trial carries, null when it has none (it is paid, or the office
     * opened it).
     *
     * @return array<string,int>|null
     */
    private function trialLimits(string $id): ?array
    {
        $sub = $this->inAcademyContext($id, fn () => $this->billing->container($id, 'LMS'));
        if ($sub === null || ! (bool) $sub->is_trial) {
            return null;
        }
        $overrides = is_string($sub->overrides) ? json_decode($sub->overrides, true) : $sub->overrides;
        $limits = is_array($overrides) ? ($overrides['trialLimits'] ?? null) : null;

        return is_array($limits) && $limits !== [] ? array_map('intval', $limits) : null;
    }

    /**
     * The LMS sub's current override limits, for the audit `before` snapshot.
     *
     * @return array<string,mixed>
     */
    private function currentOverrideLimits(string $id): array
    {
        $raw = $this->inAcademyContext($id, fn () => DB::table('module_subscriptions')
            ->where('academy_id', $id)->where('module', 'LMS')->where('status', '<>', 'ENDED')
            ->value('overrides'));

        $decoded = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : null);

        return is_array($decoded['limits'] ?? null) ? $decoded['limits'] : [];
    }

    /** Audit a Super Admin LMS action against the target academy (surfaces in the activity feed). */
    private function audit(string $academyId, string $action, string $entityType, ?string $entityId, array $after, array $before): void
    {
        $ctx = app(AuthContext::class);
        $this->inAcademyContext($academyId, fn () => Audit::log(
            $action, $entityType, $entityId, $academyId, $ctx->userId, 'SUPER_ADMIN',
            after: $after, before: $before,
        ));
    }

    /** Run $fn in the target academy's tenant context (SUPER_ADMIN) so its policies admit the write. */
    private function inAcademyContext(string $academyId, callable $fn): mixed
    {
        $ctx = app(AuthContext::class);
        $target = new AuthContext(
            userId: $ctx->userId,
            academyId: $academyId,
            role: 'SUPER_ADMIN',
            permissions: $ctx->permissions,
        );

        return Tenancy::withContext($target, $fn);
    }
}
