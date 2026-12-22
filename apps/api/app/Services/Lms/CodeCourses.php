<?php

declare(strict_types=1);

namespace App\Services\Lms;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * Which courses an access code covers, and which of them it can open right now. The one rule behind
 * redeeming a code and behind the "waiting on a course" line in the learner's library, so the
 * library never tells someone to come back for a course the code would then refuse.
 */
final class CodeCourses
{
    /**
     * The courses codes cover today. One whose owner switched codes OFF (docs/lms/10 §1) is not
     * among them, even for a code minted while they were on — otherwise the switch would be
     * decorative; neither is a deleted one. The caller names the codes (`acc.code_id`).
     */
    public static function covered(string $academyId): Builder
    {
        return DB::table('access_code_courses as acc')
            ->join('courses as c', 'c.id', '=', 'acc.course_id')
            ->where('c.academy_id', $academyId)
            ->where('c.code_enabled', true)
            ->whereNull('c.deleted_at')
            ->orderBy('c.title')
            ->select([
                'acc.code_id', 'c.id', 'c.title', 'c.slug', 'c.status',
                DB::raw(CourseSale::hasReadyLessonSql('c.id').' as has_ready_lesson'),
            ]);
    }

    /**
     * Open = what the site itself offers by code right now: published, with something to open.
     * A draft, an archived course, an empty one, one whose only video is not ready: not open.
     */
    public static function isOpen(object $course): bool
    {
        return (string) $course->status === 'PUBLISHED' && (bool) $course->has_ready_lesson;
    }
}
