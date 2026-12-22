<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\CourseSale;
use App\Services\Lms\SiteStanding;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Code redemption (docs/lms/03) — the academy's paywall substitute. A signed-in learner enters a
 * code; if it is live, unexpired and under its redemption cap, they become enrolled in the courses
 * it covers that can be opened right now. The whole request already runs inside the
 * ResolveAcademyContext transaction, so the `lockForUpdate` + cap check is race-safe: two learners
 * racing a single-use code cannot both win.
 *
 * A code is used up only for something it opens. What it would give THIS learner is worked out
 * first, from the same rule the catalogue sells by ({@see CourseSale}); a code that would give
 * nothing is turned away before anything is written, because the request's transaction commits on
 * a refusal — a count or an enrolment written first would stay.
 *
 * A price_minor = 0 course needs no code at all: `enrollFree` is the one-click path for it, creating
 * the same enrollment row with a null `source_code_id` (the column already allows it).
 */
final class RedemptionController extends Controller
{
    use InteractsWithLearner;

    /**
     * POST /api/learn/redeem — redeem a code → enrollment(s).
     *
     * The answer, for a code that is valid:
     *  - it opens a course now → the use is counted once and the learner is enrolled in every course
     *    of the code that is open (published, with a lesson that can be opened);
     *  - some of its courses are not open yet → those are left alone and counted in `pending_count`.
     *    The code stays this learner's: entering it again later enrols them in what has opened since,
     *    with no second use counted and whether or not the code has expired or filled up meanwhile;
     *  - the learner already holds every course it could open → 200 `already_enrolled`, nothing
     *    written, so the code is still whole for someone else;
     *  - nothing it covers is open → 422 `code_course_unavailable`, nothing written.
     *
     * An enrolment that already exists keeps its status and its date; the one thing written on it is
     * the code itself, beside the order it was bought with, when the code is used up for another of
     * its courses. A code this learner has already used
     * opens only courses they have never held: access that was taken away comes back with something
     * new — a purchase, a code they have not used, the office — and never by typing an old code again.
     *
     * A lapsed site takes no code at all (422 `site_lapsed`): a code is a new sale, even one this
     * learner typed before. It is not spent, so it still works once the trainer renews.
     *
     * A code that is turned away says why with its own `code`, and nothing is written:
     * `code_invalid` (no such code), `code_inactive` (switched off), `code_expired`,
     * `code_used_up` (every use taken), `code_no_courses` (its courses stopped taking codes).
     */
    public function redeem(Request $request): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        SiteStanding::refuseNew();
        $learnerId = $this->learner()->getKey();

        $data = $request->validate([
            'code' => ['required', 'string', 'max:64'],
        ]);
        $codeStr = trim($data['code']);

        // Row-lock the code so the redemptions_count check can't race (single-use codes).
        $code = DB::table('access_codes')
            ->where('academy_id', $academyId)
            ->whereRaw('lower(code) = lower(?)', [$codeStr])
            ->lockForUpdate()
            ->first();

        if ($code === null) {
            Refusal::field('code', 'code_invalid', 'That code is not valid.');
        }
        if (! $code->is_active) {
            Refusal::field('code', 'code_inactive', 'That code is no longer active.');
        }

        // The expiry and the cap are about a FIRST use. A learner who redeemed in time already
        // holds the code, and comes back only for the courses that were not open on the day.
        $already = DB::table('code_redemptions')
            ->where('academy_id', $academyId)
            ->where('code_id', $code->id)
            ->where('learner_id', $learnerId)
            ->exists();

        if (! $already && $code->expires_at !== null && Carbon::parse($code->expires_at)->isPast()) {
            Refusal::field('code', 'code_expired', 'That code has expired.');
        }

        // A course whose owner switched codes OFF (docs/lms/10 §1) stops honouring them, even for a
        // code that was minted while they were on — otherwise the switch would be decorative. The
        // code's other courses still unlock, so a mixed batch degrades instead of failing whole.
        $covered = DB::table('access_code_courses as acc')
            ->join('courses as c', 'c.id', '=', 'acc.course_id')
            ->where('acc.code_id', $code->id)
            ->where('c.academy_id', $academyId)
            ->where('c.code_enabled', true)
            ->whereNull('c.deleted_at')
            ->orderBy('c.title')
            ->get([
                'c.id', 'c.title', 'c.slug', 'c.status',
                DB::raw(CourseSale::hasReadyLessonSql('c.id').' as has_ready_lesson'),
            ]);

        if ($covered->isEmpty()) {
            Refusal::field('code', 'code_no_courses', 'This code no longer unlocks any course. Please buy the course instead.');
        }
        // A spent code is spent whatever its courses are doing — said before anything about them.
        if (! $already && $code->max_redemptions !== null && $code->redemptions_count >= $code->max_redemptions) {
            Refusal::field('code', 'code_used_up', 'That code has been fully used.');
        }

        // Open = what the site itself offers by code right now: published, with something to open.
        // A draft, an archived course, an empty one, one whose only video is not ready: not open.
        $isOpen = fn (object $c): bool => (string) $c->status === 'PUBLISHED' && (bool) $c->has_ready_lesson;

        $mine = DB::table('enrollments')
            ->where('academy_id', $academyId)
            ->where('learner_id', $learnerId)
            ->whereIn('course_id', $covered->pluck('id'))
            ->get(['course_id', 'status'])
            ->keyBy(fn (object $e): string => (string) $e->course_id);
        $holds = fn (object $c): bool => (string) ($mine->get((string) $c->id)->status ?? '') === 'ACTIVE';

        // What the code can still give this learner: a course they are not in.
        //
        // A first use is a new grant, counted below, and restores access that was removed, as a new
        // purchase would. A code the learner has ALREADY used gives only what they never held: the
        // courses that were not open on the day. It must not re-open a removed one, or typing it
        // again would undo the removal for free. Whether this code was the one that gave the lost
        // access cannot be read back from the row (an order that re-activates it becomes its
        // source, and so does a second code), so the row's existence is the test, not its source.
        $canGive = function (object $c) use ($holds, $mine, $already): bool {
            if ($holds($c)) {
                return false;
            }

            return ! $already || $mine->get((string) $c->id) === null;
        };

        // Given now: the open ones. Left for later, and counted for the learner: the rest.
        $grants = $covered->filter($isOpen)->filter($canGive);
        $pending = $covered->reject($isOpen)->filter($canGive)->count();

        if (! $already) {
            if ($grants->isEmpty()) {
                $held = $covered->filter($isOpen)->filter($holds);
                if ($held->isEmpty()) {
                    // Nothing was written above, and nothing is: the code is as it was.
                    Refusal::because(
                        'code_course_unavailable',
                        'The course this code opens is not available right now. Your code has not been used — try it again later.',
                    );
                }

                // They already have what it opens. The code is not spent on it.
                return response()->json([
                    'ok' => true,
                    'already_redeemed' => false,
                    'already_enrolled' => true,
                    'courses' => $this->presentCourses($held),
                    'pending_count' => $pending,
                ]);
            }

            DB::table('code_redemptions')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'code_id' => $code->id,
                'learner_id' => $learnerId,
            ]);
            DB::table('access_codes')->where('id', $code->id)->update([
                'redemptions_count' => $code->redemptions_count + 1,
                'updated_at' => now(),
            ]);

            // A course of this code they had BOUGHT now has two sources, and the code is written
            // beside the order: a refund then gives the money back and leaves the course
            // (CourseOrders::revokeAccess). Only on a first use. By a later one the code may have
            // given this course before and had it taken away, and must not get it back this way.
            DB::table('enrollments')
                ->where('academy_id', $academyId)
                ->where('learner_id', $learnerId)
                ->whereIn('course_id', $covered->filter($holds)->pluck('id'))
                ->where('status', 'ACTIVE')
                ->whereNotNull('source_order_id')
                ->whereNull('source_code_id')
                ->update(['source_code_id' => $code->id]);
        }

        foreach ($grants as $course) {
            DB::table('enrollments')->updateOrInsert(
                ['learner_id' => $learnerId, 'course_id' => $course->id],
                [
                    'academy_id' => $academyId,
                    'source_code_id' => $code->id,
                    'status' => 'ACTIVE',
                    'enrolled_at' => now(),
                ],
            );
        }

        // What the learner can open with this code: the courses just added, and the ones on the
        // site they already held.
        $granted = $grants->pluck('id')->map('strval')->all();
        $courses = $covered->filter(fn (object $c): bool => in_array((string) $c->id, $granted, true)
            || ((string) $c->status === 'PUBLISHED' && $holds($c)));

        return response()->json([
            'ok' => true,
            'already_redeemed' => $already,
            'already_enrolled' => false,
            'courses' => $this->presentCourses($courses),
            // Courses of this code that are not open yet. Counted, never named: a draft is not
            // public. The same code opens them for this learner later.
            'pending_count' => $pending,
        ]);
    }

    /**
     * @param  Collection<int, object>  $courses
     * @return list<array{id: string, title: string, slug: string}>
     */
    private function presentCourses(Collection $courses): array
    {
        return $courses->map(fn (object $c): array => [
            'id' => (string) $c->id,
            'title' => (string) $c->title,
            'slug' => (string) $c->slug,
        ])->values()->all();
    }

    /** POST /api/learn/courses/{slug}/enroll — self-enroll in a FREE course, no code needed. */
    public function enrollFree(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $learner = $this->learner();

        $course = DB::table('courses')
            ->where('slug', $slug)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->first(['id', 'title', 'slug', 'price_minor']);
        if ($course === null) {
            Refusal::because('course_not_found', 'Course not found.', 404);
        }
        // The price is the authorisation: a paid course goes through checkout or a code, never here.
        if ((int) $course->price_minor !== 0) {
            Refusal::because('course_not_free', 'This course must be purchased.', 403);
        }

        $existing = DB::table('enrollments')
            ->where('learner_id', $learner->getKey())
            ->where('course_id', $course->id)
            ->first(['status']);

        // A staff-revoked enrollment must NOT be undone by re-enrolling — free is not a way around a ban.
        if ($existing !== null && $existing->status !== 'ACTIVE') {
            Refusal::because('access_revoked', 'Your access to this course was revoked.', 403);
        }

        if ($existing === null) {
            // A lapsed site lets no one new in, free or not; someone already inside is answered
            // as before.
            SiteStanding::refuseNew();

            // A course with no lesson left, or none that can be opened yet, stays published but
            // is not on offer (CourseSale) — checked before the write, and never against someone
            // already inside.
            if (! CourseSale::hasReadyLesson((string) $course->id)) {
                CourseSale::refuseSale();
            }

            DB::table('enrollments')->insert([
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'learner_id' => $learner->getKey(),
                'course_id' => $course->id,
                'source_code_id' => null,
                'status' => 'ACTIVE',
                'enrolled_at' => now(),
            ]);
        }

        return response()->json([
            'ok' => true,
            'already_enrolled' => $existing !== null,
            'course' => [
                'id' => (string) $course->id,
                'title' => (string) $course->title,
                'slug' => (string) $course->slug,
            ],
        ]);
    }
}
