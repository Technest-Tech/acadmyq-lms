<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Quizzes\QuizMarks;
use App\Services\Lms\TrainerSetup;
use App\Services\ModuleBilling;
use App\Services\PlatformAccounts;
use App\Support\AuthContext;
use App\Support\CustomDomain;
use App\Support\Entitlement;
use App\Support\LmsMedia;
use App\Support\LmsSite;
use App\Support\SubscriptionStanding;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The course platform's own dashboard (docs/lms) — what an LMS client sees instead of the school
 * management dashboard. Everything here is RLS-scoped to the academy, so the numbers are the
 * client's own: their catalogue, their learners, their enrolments, and the public site their
 * subdomain resolves to.
 *
 * `subdomain` is Super-Admin-WRITE under RLS but owner-READ, which is exactly what this needs: the
 * client can see (and link to) their site without being able to change it.
 */
final class DashboardController extends Controller
{
    use InteractsWithLms;

    /**
     * GET /api/courses/dashboard — headline stats + the client's public site + recent activity, and
     * above them the first steps of a new account and what needs the trainer now ({@see TrainerSetup}).
     */
    public function show(): JsonResponse
    {
        Gate::authorize('course.read');
        $academyId = $this->currentAcademyId();

        $courses = DB::table('courses')->whereNull('deleted_at')
            ->selectRaw('count(*) as total')
            ->selectRaw("count(*) filter (where status = 'PUBLISHED') as published")
            ->selectRaw("count(*) filter (where status = 'DRAFT') as draft")
            ->first();

        $learners = DB::table('learners')
            ->selectRaw('count(*) as total')
            ->selectRaw("count(*) filter (where status = 'ACTIVE') as active")
            ->first();

        $enrollments = DB::table('enrollments')
            ->selectRaw('count(*) as total')
            ->selectRaw("count(*) filter (where status = 'ACTIVE') as active")
            ->first();

        $codes = DB::table('access_codes')
            ->selectRaw('count(*) as total')
            ->selectRaw('count(*) filter (where is_active) as active')
            ->selectRaw('coalesce(sum(redemptions_count), 0) as redeemed')
            ->first();

        $certificates = (int) DB::table('course_certificates')->whereNull('revoked_at')->count();
        $lessons = (int) DB::table('lessons')->count();

        // The bookshop (docs/lms/11). Same three shapes as courses so the dashboard's catalogue
        // card can print "3 published / 1 draft" for books without a second query shape.
        $products = DB::table('digital_products')->whereNull('deleted_at')
            ->selectRaw('count(*) as total')
            ->selectRaw("count(*) filter (where status = 'PUBLISHED') as published")
            ->selectRaw("count(*) filter (where status = 'DRAFT') as draft")
            ->first();

        $site = $this->site($academyId);
        $papersWaiting = QuizMarks::waitingCount($academyId);

        return response()->json([
            'stats' => [
                'courses' => (int) ($courses->total ?? 0),
                'published_courses' => (int) ($courses->published ?? 0),
                'draft_courses' => (int) ($courses->draft ?? 0),
                'lessons' => $lessons,
                'learners' => (int) ($learners->total ?? 0),
                'active_learners' => (int) ($learners->active ?? 0),
                'enrollments' => (int) ($enrollments->total ?? 0),
                'active_enrollments' => (int) ($enrollments->active ?? 0),
                'codes' => (int) ($codes->total ?? 0),
                'active_codes' => (int) ($codes->active ?? 0),
                'redeemed_codes' => (int) ($codes->redeemed ?? 0),
                'certificates' => $certificates,
                'products' => (int) ($products->total ?? 0),
                'published_products' => (int) ($products->published ?? 0),
                'draft_products' => (int) ($products->draft ?? 0),
                'papers_waiting' => $papersWaiting,
                'product_owners' => (int) DB::table('product_entitlements')
                    ->where('status', 'ACTIVE')->count(),
            ],
            // Used against the cap, with the state the screen warns on: `near` from 80 percent,
            // `full` at the cap, and `over_bytes` when a finished video took it past (docs/lms/14 A11).
            'storage' => LmsMedia::usage($academyId),
            // Where the trainer stands with us: trial or paid until when, what is used against the
            // caps, what they agreed to pay and how to renew (docs/lms/v1 V1-07, R8).
            'plan' => $this->plan(
                $academyId,
                (int) ($courses->published ?? 0),
                (int) ($learners->active ?? 0),
            ),
            'site' => $site,
            'recent_enrollments' => $this->recentEnrollments(),
            'top_courses' => $this->topCourses(),
            // `setup`: the first steps towards a link the trainer can sell from, each read from
            // what the account really holds. `attention`: what waits on the trainer right now.
            // Both name the academy in every query (docs/lms/v1 V1-08).
        ] + TrainerSetup::of($academyId, $site['url'], Gate::allows('course_order.read'), $papersWaiting));
    }

    /**
     * The client's course-platform plan, or null when no live subscription governs the module.
     *
     * - `standing` — {@see SubscriptionStanding}: trial (ends, days left), active (paid until,
     *   interval), ended without a renewal (since when), with `warn` from the configured days.
     * - `usage` — what the caps count (published courses, active learners; storage is the
     *   dashboard's own `storage` block) against the caps the code enforces. A null limit means no
     *   cap was set for this client: the screen says so, and never promises "unlimited".
     * - `price` — ONLY what this client agreed in its account in the platform book (the running
     *   recurring line), and only to the client's owner. Never the module row's own price (an old
     *   client's row can carry a copy of the plan catalogue's placeholder) nor the catalogue's.
     * - `pay_url` — the account's pay page, to the owner, when the client has an account.
     *
     * @return array<string,mixed>|null
     */
    private function plan(string $academyId, int $publishedCourses, int $activeLearners): ?array
    {
        $sub = app(ModuleBilling::class)->container($academyId, 'LMS');
        if ($sub === null) {
            return null;
        }

        $account = null;
        if (app(AuthContext::class)->role === 'ACADEMY_OWNER') {
            $raw = DB::selectOne('select app.my_account_plan() as p')->p ?? null;
            $account = is_string($raw) ? json_decode($raw, true) : null;
        }
        $line = is_array($account['recurring'] ?? null) ? $account['recurring'] : null;
        $token = is_array($account) && is_string($account['pay_token'] ?? null) && $account['pay_token'] !== ''
            ? $account['pay_token'] : null;

        return [
            'standing' => SubscriptionStanding::of($sub),
            'usage' => [
                'courses' => ['used' => $publishedCourses, 'limit' => Entitlement::limitFor($academyId, 'maxCourses')],
                'learners' => ['used' => $activeLearners, 'limit' => Entitlement::limitFor($academyId, 'maxLearners')],
            ],
            'price' => $line === null || (int) ($line['amount_minor'] ?? 0) <= 0 ? null : [
                'amount_minor' => (int) $line['amount_minor'],
                'currency' => (string) $line['currency'],
                'interval' => (string) $line['interval'],
            ],
            'pay_url' => $token === null ? null : app(PlatformAccounts::class)->payUrl($token),
        ];
    }

    /**
     * The client's public learner site. `subdomain` is owner-readable under RLS; the URL is built
     * from LMS_SITE_ROOT_DOMAIN when configured, else the in-app path the learner site also serves.
     */
    private function site(string $academyId): array
    {
        $subdomain = DB::table('academies')->where('id', $academyId)->value('subdomain');

        return LmsSite::block(
            $subdomain !== null ? (string) $subdomain : null,
            LmsSite::ownsRoot($academyId),
            // A client who bought their own address expects to be sent to IT, not to the platform
            // handle it resolves through (docs/custom-domains).
            CustomDomain::primaryOrigin($academyId, 'LMS'),
        ) + [
            'published_courses' => (int) DB::table('courses')
                ->where('status', 'PUBLISHED')->whereNull('deleted_at')->count(),
        ];
    }

    /** @return list<array<string,mixed>> the latest enrolments, for the activity feed. */
    private function recentEnrollments(): array
    {
        return DB::table('enrollments as e')
            ->join('learners as l', 'l.id', '=', 'e.learner_id')
            ->join('courses as c', 'c.id', '=', 'e.course_id')
            ->orderByDesc('e.enrolled_at')
            ->limit(8)
            ->get(['e.id', 'e.enrolled_at', 'l.full_name as learner_name', 'c.title as course_title'])
            ->map(fn (object $r): array => [
                'id' => (string) $r->id,
                'learner_name' => (string) $r->learner_name,
                'course_title' => (string) $r->course_title,
                'enrolled_at' => $this->iso($r->enrolled_at),
            ])
            ->all();
    }

    /** @return list<array<string,mixed>> the busiest courses by active enrolment. */
    private function topCourses(): array
    {
        return DB::table('courses as c')
            ->leftJoin('enrollments as e', function ($join): void {
                $join->on('e.course_id', '=', 'c.id')->where('e.status', '=', 'ACTIVE');
            })
            ->whereNull('c.deleted_at')
            ->groupBy('c.id', 'c.title', 'c.slug', 'c.status')
            ->orderByDesc(DB::raw('count(e.id)'))
            ->orderBy('c.title')
            ->limit(5)
            ->get(['c.id', 'c.title', 'c.slug', 'c.status', DB::raw('count(e.id) as learners')])
            ->map(fn (object $r): array => [
                'id' => (string) $r->id,
                'title' => (string) $r->title,
                'slug' => (string) $r->slug,
                'status' => (string) $r->status,
                'learners' => (int) $r->learners,
            ])
            ->all();
    }
}
