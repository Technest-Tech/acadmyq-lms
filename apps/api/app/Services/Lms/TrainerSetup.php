<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\LmsSite;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What the trainer's dashboard says above the numbers (docs/lms/v1 V1-08): how far a new account got
 * towards a first link it can sell from, and what is waiting on the trainer right now.
 *
 * Nobody ticks a step by hand. Each one is read from what the account really holds, and the rule for
 * "this course can be had" is {@see CourseSale}'s, never a second copy of it:
 *
 *  - `site`     the site has an address and carries something the trainer wrote or uploaded
 *               themselves ({@see IDENTITY}): a logo, a tagline, a headline or its line, a few words
 *               about them. A saved profile is not that by itself: a sign-up leaves a row holding
 *               only a brand colour, and any save stores the name the sign-up already gave;
 *  - `payment`  a live receiving account exists ({@see CourseSale::acceptsPayments()}). A trainer
 *               who gives free courses or sells by access codes needs none: once a course of theirs
 *               is on offer without one, the step is done and `payment_not_needed` says why;
 *  - `lesson`   a course that is not archived has a lesson a learner can open now
 *               ({@see CourseSale::hasReadyLessonSql()}: a video still processing is not one);
 *  - `publish`  a course is published AND on offer (`CourseSale::state()['available']`);
 *  - `learner`  the first learner signed up on the site. An order or an enrolment needs a learner, so
 *               this is also "the first order arrived".
 *
 * The same pass over the published courses gives the second half, `attention`: published courses
 * that are not on offer, with CourseSale's own reason; receipts waiting for a decision; lessons
 * whose uploaded video failed.
 *
 * Every query names the academy and never leans on RLS alone to scope it: a Super Admin who entered
 * an academy is admitted to more rows than its owner, and a setup card built from somebody else's
 * courses would be worse than none.
 */
final class TrainerSetup
{
    /** How long after it was opened an account still counts as new, in days (as the school's card). */
    public const NEW_FOR_DAYS = 60;

    /** How many courses or lessons a "needs you" line names; the count is always the whole number. */
    private const LISTED = 5;

    /**
     * The fields of the stored site profile that only the trainer fills in, as [block, field]. One
     * of them non-empty is the site's identity. Not the brand name (the sign-up asked for it and
     * every save stores it) and not the brand colour (a new account is given one).
     */
    private const IDENTITY = [
        ['brand', 'logo_url'],
        ['brand', 'tagline'],
        ['hero', 'title'],
        ['hero', 'subtitle'],
        ['about', 'body'],
    ];

    /**
     * @param  ?string  $siteUrl  the academy's site URL as {@see LmsSite::url()} built it, or null
     * @param  bool  $seesOrders  may the person asking read orders (`course_order.read`)?
     * @param  int  $papersWaiting  handed-in papers the trainer has still to mark
     * @return array{setup: array<string,mixed>, attention: array<string,mixed>}
     */
    public static function of(string $academyId, ?string $siteUrl, bool $seesOrders, int $papersWaiting = 0): array
    {
        $acceptsPayments = CourseSale::acceptsPayments($academyId);

        // One pass over what is published: the first course on offer, and the ones that are not.
        $onOffer = null;
        $offSale = [];
        foreach (self::publishedCourses($academyId) as $course) {
            $sale = CourseSale::state(
                $course,
                $acceptsPayments,
                (bool) $course->has_lessons,
                (bool) $course->has_ready_lesson,
            );
            if ($sale['available']) {
                $onOffer ??= $course;

                continue;
            }
            $offSale[] = [
                'id' => (string) $course->id,
                'title' => (string) $course->title,
                'sale_blocker' => $sale['sale_blocker'],
            ];
        }

        $readyCourseId = self::latestCourse($academyId, withReadyLesson: true);

        $done = [
            'site' => $siteUrl !== null && self::hasIdentity($academyId),
            'payment' => $acceptsPayments || $onOffer !== null,
            'lesson' => $readyCourseId !== null,
            'publish' => $onOffer !== null,
            'learner' => DB::table('learners')->where('academy_id', $academyId)->exists(),
        ];

        $shareUrl = $onOffer === null ? null : LmsSite::courseUrl($siteUrl, (string) $onOffer->slug);

        return [
            'setup' => [
                // Gone once every step is done. Before that: a new account always sees it, and so
                // does one with no learner yet, however old. A client that has been selling for
                // months is never shown a beginner's card for the one step it happens not to use.
                'show' => in_array(false, $done, true) && (self::isNew($academyId) || ! $done['learner']),
                'done' => $done,
                'payment_not_needed' => ! $acceptsPayments && $onOffer !== null,
                // The course to carry on with: the one waiting to be published, else the one still
                // waiting for its first lesson. Null when there is none, or nothing left to do in one.
                'course_id' => $onOffer !== null
                    ? null
                    : ($readyCourseId ?? self::latestCourse($academyId, withReadyLesson: false)),
                // The link to hand out: the newest course on offer, at its public address.
                'share' => $shareUrl === null ? null : [
                    'course_id' => (string) $onOffer->id,
                    'title' => (string) $onOffer->title,
                    'url' => $shareUrl,
                ],
            ],
            'attention' => [
                // Null, not zero, for someone who may not see orders: there is nothing to tell them.
                'receipts' => $seesOrders
                    ? (int) DB::table('course_orders')
                        ->where('academy_id', $academyId)
                        ->where('status', 'UNDER_REVIEW')
                        ->count()
                    : null,
                'papers' => $papersWaiting,
                'off_sale' => [
                    'count' => count($offSale),
                    'courses' => array_slice($offSale, 0, self::LISTED),
                ],
                'failed_videos' => self::failedVideos($academyId),
            ],
        ];
    }

    /**
     * The academy's published courses, newest first, each with the two facts CourseSale cannot read
     * from the row: whether it has lessons, and whether one of them can be opened now.
     *
     * @return Collection<int, object>
     */
    private static function publishedCourses(string $academyId): Collection
    {
        return DB::table('courses as c')
            ->where('c.academy_id', $academyId)
            ->where('c.status', 'PUBLISHED')
            ->whereNull('c.deleted_at')
            ->orderByDesc('c.published_at')
            ->orderByDesc('c.created_at')
            ->get([
                'c.id', 'c.title', 'c.slug', 'c.price_minor', 'c.checkout_enabled', 'c.code_enabled',
                DB::raw('exists (select 1 from lessons l where l.course_id = c.id) as has_lessons'),
                DB::raw(CourseSale::hasReadyLessonSql('c.id').' as has_ready_lesson'),
            ]);
    }

    /** Does the academy's stored site profile hold anything the trainer put there themselves? */
    private static function hasIdentity(string $academyId): bool
    {
        $stored = DB::table('lms_site_profiles')->where('academy_id', $academyId)->value('content');
        $stored = is_string($stored) ? json_decode($stored, true) : $stored;
        if (! is_array($stored)) {
            return false;
        }

        foreach (self::IDENTITY as [$block, $field]) {
            $value = $stored[$block][$field] ?? null;
            if (is_string($value) && trim($value) !== '') {
                return true;
            }
        }

        return false;
    }

    /** The newest course that is not archived (and, when asked, has a lesson that can be opened). */
    private static function latestCourse(string $academyId, bool $withReadyLesson): ?string
    {
        $id = DB::table('courses as c')
            ->where('c.academy_id', $academyId)
            ->where('c.status', '!=', 'ARCHIVED')
            ->whereNull('c.deleted_at')
            ->when($withReadyLesson, fn ($q) => $q->whereRaw(CourseSale::hasReadyLessonSql('c.id')))
            ->orderByDesc('c.created_at')
            ->value('c.id');

        return $id === null ? null : (string) $id;
    }

    /**
     * Lessons whose uploaded file failed processing, in courses that are still in use. A failed
     * upload nobody attached to a lesson is not listed: there is nowhere to send the trainer for it.
     *
     * @return array{count: int, lessons: list<array{lesson_id: string, lesson_title: string, course_id: string, course_title: string}>}
     */
    private static function failedVideos(string $academyId): array
    {
        $query = DB::table('lessons as l')
            ->join('media_assets as m', 'm.id', '=', 'l.media_asset_id')
            ->join('courses as c', 'c.id', '=', 'l.course_id')
            ->where('l.academy_id', $academyId)
            ->where('m.academy_id', $academyId)
            ->where('c.academy_id', $academyId)
            ->where('m.status', 'FAILED')
            ->where('c.status', '!=', 'ARCHIVED')
            ->whereNull('c.deleted_at');

        $count = (int) (clone $query)->count();

        return [
            'count' => $count,
            'lessons' => $count === 0 ? [] : $query
                ->orderByDesc('m.updated_at')
                ->orderBy('l.id')
                ->limit(self::LISTED)
                ->get(['l.id', 'l.title', 'c.id as course_id', 'c.title as course_title'])
                ->map(fn (object $r): array => [
                    'lesson_id' => (string) $r->id,
                    'lesson_title' => (string) $r->title,
                    'course_id' => (string) $r->course_id,
                    'course_title' => (string) $r->course_title,
                ])
                ->all(),
        ];
    }

    private static function isNew(string $academyId): bool
    {
        $createdAt = DB::table('academies')->where('id', $academyId)->value('created_at');

        return $createdAt !== null
            && Carbon::parse((string) $createdAt)->greaterThan(now()->subDays(self::NEW_FOR_DAYS));
    }
}
