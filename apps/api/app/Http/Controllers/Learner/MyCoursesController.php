<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\CodeCourses;
use App\Services\Lms\CourseCompletion;
use App\Services\Lms\Quizzes\QuizAttempts;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The learner's own courses (docs/lms/v1 V1-08): what they can open, whether or not it is still on
 * the site. The public catalogue lists what is on offer, so a course the trainer archived is not in
 * it — while everyone who has it keeps it (PlayerController).
 */
final class MyCoursesController extends Controller
{
    use InteractsWithLearner;

    /**
     * GET /api/learn/my-courses
     *
     *  - `courses`: every course this learner may open in the player, the last one they studied
     *    first, then the newest. How far they got in each comes with the course itself;
     *  - `waiting_codes`: their own codes that still have something for them. `pending_count`: courses
     *    not open yet, counted and never named, because a draft is not public. `ready_count`: ones
     *    that have opened since; entering the same code again adds them (RedemptionController).
     */
    public function index(): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $learnerId = (string) $this->learner()->getKey();
        // A quiz whose time ended in a closed browser may have finished a lesson.
        QuizAttempts::closeOverdue($academyId, $learnerId);

        $courses = DB::table('enrollments as e')
            ->join('courses as c', 'c.id', '=', 'e.course_id')
            ->where('e.academy_id', $academyId)
            ->where('e.learner_id', $learnerId)
            ->where('e.status', 'ACTIVE')
            // The player's own condition: never a draft, never a deleted course.
            ->whereIn('c.status', ['PUBLISHED', 'ARCHIVED'])
            ->whereNull('c.deleted_at')
            ->leftJoin('course_certificates as cert', function ($join): void {
                $join->on('cert.course_id', '=', 'e.course_id')->on('cert.learner_id', '=', 'e.learner_id')->whereNull('cert.revoked_at');
            })
            ->get([
                'c.id', 'c.title', 'c.slug', 'c.subtitle', 'c.cover_image_path', 'c.status',
                'e.enrolled_at', 'cert.issued_at as certificate_issued_at',
                DB::raw('(select count(*) from lessons l where l.course_id = c.id and '.CourseCompletion::countsSql('l').') as lesson_count'),
                DB::raw('(select coalesce(sum(l.duration_seconds), 0) from lessons l where l.course_id = c.id) as duration_seconds'),
                DB::raw('(select max(p.updated_at) from lesson_progress p where p.course_id = c.id and p.learner_id = e.learner_id) as last_studied_at'),
            ])
            ->sortByDesc(fn (object $c): array => [(string) $c->last_studied_at, (string) $c->enrolled_at])
            ->values()
            ->map(fn (object $c): array => [
                'id' => (string) $c->id,
                'title' => (string) $c->title,
                'slug' => (string) $c->slug,
                'subtitle' => $c->subtitle,
                'cover_image_path' => LmsMedia::coverUrl($c->cover_image_path),
                'lesson_count' => (int) $c->lesson_count,
                'duration_seconds' => (int) $c->duration_seconds,
                // Taken off the site since: it has no sales page to lead to, only the player.
                'on_site' => (string) $c->status === 'PUBLISHED',
                'enrolled_at' => $this->iso($c->enrolled_at),
                'last_studied_at' => $this->iso($c->last_studied_at),
                'certificate_issued_at' => $this->iso($c->certificate_issued_at),
            ]);

        return response()->json([
            'courses' => $courses,
            'waiting_codes' => $this->waitingCodes($academyId, $learnerId),
        ]);
    }

    /** @return list<array{code: string, pending_count: int, ready_count: int}> */
    private function waitingCodes(string $academyId, string $learnerId): array
    {
        $codes = DB::table('code_redemptions as r')
            ->join('access_codes as a', 'a.id', '=', 'r.code_id')
            ->where('r.academy_id', $academyId)
            ->where('r.learner_id', $learnerId)
            // Switched off by the trainer: it gives nothing more, to anyone.
            ->where('a.is_active', true)
            ->orderBy('r.redeemed_at')
            ->get(['a.id', 'a.code']);
        if ($codes->isEmpty()) {
            return [];
        }

        // A code already used gives only what its learner never held (RedemptionController), so any
        // enrolment row, removed ones included, takes the course off the list.
        $held = DB::table('enrollments')
            ->where('academy_id', $academyId)
            ->where('learner_id', $learnerId)
            ->pluck('course_id');

        /** @var Collection<string, Collection<int, object>> $left */
        $left = CodeCourses::covered($academyId)
            ->whereIn('acc.code_id', $codes->pluck('id'))
            ->whereNotIn('c.id', $held)
            ->get()
            ->groupBy('code_id');

        return $codes
            ->filter(fn (object $code): bool => $left->has((string) $code->id))
            ->map(function (object $code) use ($left): array {
                [$ready, $pending] = $left->get((string) $code->id)->partition(CodeCourses::isOpen(...));

                return [
                    'code' => (string) $code->code,
                    'pending_count' => $pending->count(),
                    'ready_count' => $ready->count(),
                ];
            })
            ->values()
            ->all();
    }
}
