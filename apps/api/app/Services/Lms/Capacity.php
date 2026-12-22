<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\Entitlement;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** All entry points run inside Tenancy::withContext, including the admin's target academy. */
final class Capacity
{
    /** Lock before reading the current status AND counting. PostgreSQL releases it at transaction end. */
    private static function lock(string $academyId, string $resource): void
    {
        if (DB::transactionLevel() === 0) {
            throw new \LogicException('LMS capacity changes require a tenant transaction.');
        }
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["lms:$resource:$academyId"]);
    }

    /** Return the previous state for the caller's audit trail. */
    public static function setCourseStatus(string $academyId, string $id, string $status): object
    {
        self::lock($academyId, 'courses');
        $query = DB::table('courses')->where('academy_id', $academyId)->where('id', $id)->whereNull('deleted_at');
        $course = (clone $query)->lockForUpdate()
            ->first(['title', 'status', 'published_at', 'price_minor', 'checkout_enabled', 'code_enabled']);
        abort_if($course === null, 404, 'Course not found.');

        if ($status === 'PUBLISHED') {
            if (! CourseSale::hasLessons($id)) {
                throw ValidationException::withMessages(['status' => ['Add at least one lesson before publishing this course.']]);
            }
            // Going live needs a lesson that can be opened and a way in (CourseSale). A course that
            // is already live is left alone: it is shown as off sale instead, so neither refusal
            // fires on a re-publish.
            if ($course->status !== 'PUBLISHED') {
                if (! CourseSale::hasReadyLesson($id)) {
                    CourseSale::refusePublishUnready();
                }
                if (! CourseSale::state($course, CourseSale::acceptsPayments($academyId), hasLessons: true, hasReadyLesson: true)['available']) {
                    CourseSale::refusePublish();
                }
            }
            $cap = Entitlement::limitFor($academyId, 'maxCourses');
            if ($course->status !== 'PUBLISHED' && $cap !== null && DB::table('courses')
                ->where('academy_id', $academyId)->whereNull('deleted_at')->where('status', 'PUBLISHED')->count() >= $cap) {
                abort(response()->json([
                    'code' => 'course_limit_reached',
                    'message' => 'Published course limit reached. Archive a course or upgrade your plan.',
                ], 402));
            }
        }

        $query->update([
            'status' => $status,
            'published_at' => $status === 'PUBLISHED' ? ($course->published_at ?? now()) : $course->published_at,
            'updated_at' => now(),
        ]);

        return $course;
    }

    /**
     * One registration at a time on this site, until the caller's transaction ends. Taken before
     * anything a registration reads, so each check sees what the registration ahead of it wrote.
     * {@see beforeRegistration} takes the same lock again (it is re-entrant) and counts under it.
     */
    public static function holdRegistrations(string $academyId): void
    {
        self::lock($academyId, 'learners');
    }

    /** Signups and reactivations consume a seat. Blocking releases it; logging in does not consume another. */
    public static function beforeRegistration(string $academyId): void
    {
        self::lock($academyId, 'learners');
        self::checkLearnerLimit($academyId);
    }

    public static function setLearnerStatus(string $academyId, string $id, string $status): object
    {
        self::lock($academyId, 'learners');
        $query = DB::table('learners')->where('academy_id', $academyId)->where('id', $id);
        $learner = (clone $query)->lockForUpdate()->first(['full_name', 'status']);
        abort_if($learner === null, 404, 'Learner not found.');
        if ($status === 'ACTIVE' && $learner->status !== 'ACTIVE') {
            self::checkLearnerLimit($academyId);
        }
        $query->update(['status' => $status, 'updated_at' => now()]);

        return $learner;
    }

    /**
     * The places on this site. Only a count taken under {@see holdRegistrations} may decide a write.
     *
     * @return array{limit: ?int, used: int, left: ?int} null: the plan sets no limit
     */
    public static function learnerSeats(string $academyId): array
    {
        $limit = Entitlement::limitFor($academyId, 'maxLearners');
        $used = DB::table('learners')->where('academy_id', $academyId)->where('status', 'ACTIVE')->count();

        return ['limit' => $limit, 'used' => $used, 'left' => $limit === null ? null : max(0, $limit - $used)];
    }

    private static function checkLearnerLimit(string $academyId): void
    {
        if (self::learnerSeats($academyId)['left'] === 0) {
            abort(response()->json([
                'code' => 'learner_limit_reached',
                'message' => 'No places are available. Contact the academy.',
            ], 402));
        }
    }
}
