<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Services\Lms\Quizzes\QuizPaper;
use App\Support\Lms\CertificateSettings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * When a course is finished, and the certificate that follows (docs/lms/04 §certificates).
 *
 * A course is finished when every lesson that counts is COMPLETED. A quiz lesson counts only once it
 * has questions, and only a pass completes it, so "every lesson" already says "every quiz passed".
 * The certificate is issued once per learner and course, whichever lesson came last, with a serial
 * that can be read out and typed; whether the course gives one at all, and the quiz average it takes,
 * is the trainer's choice ({@see CertificateSettings}).
 */
final class CourseCompletion
{
    /**
     * "This lesson counts towards finishing the course", as a SQL condition over one `lessons` row. The
     * one definition: the certificate, the learner's library and the trainer's list all count by it.
     *
     * @param  string  $l  the alias the `lessons` table has in the surrounding query
     */
    public static function countsSql(string $l = 'l'): string
    {
        return "({$l}.type <> 'QUIZ' or ".QuizPaper::readySql("{$l}.quiz_id").')';
    }

    /**
     * A quiz was passed: every lesson that carries it is done. Returns the course's certificate if
     * that finished it.
     */
    public static function quizPassed(string $academyId, string $learnerId, string $quizId): ?object
    {
        $lessons = DB::table('lessons')->where('academy_id', $academyId)->where('quiz_id', $quizId)->get(['id', 'course_id']);
        $done = DB::table('lesson_progress')->where('academy_id', $academyId)->where('learner_id', $learnerId)
            ->whereIn('lesson_id', $lessons->pluck('id'))->where('status', 'COMPLETED')->pluck('lesson_id');
        // Passed again: the day it was first finished stays.
        foreach ($lessons->whereNotIn('id', $done) as $lesson) {
            DB::table('lesson_progress')->updateOrInsert(
                ['learner_id' => $learnerId, 'lesson_id' => $lesson->id],
                [
                    'academy_id' => $academyId,
                    'course_id' => $lesson->course_id,
                    'status' => 'COMPLETED',
                    'completed_at' => now(),
                    'updated_at' => now(),
                ],
            );
        }

        return $lessons->isEmpty() ? null : self::issueCertificate($academyId, $learnerId, (string) $lessons[0]->course_id);
    }

    /** Every lesson that counts is done, and there is at least one. */
    public static function finished(string $academyId, string $learnerId, string $courseId): bool
    {
        $left = DB::table('lessons as l')
            ->leftJoin('lesson_progress as p', function ($join) use ($learnerId): void {
                $join->on('p.lesson_id', '=', 'l.id')->where('p.learner_id', $learnerId)->where('p.status', 'COMPLETED');
            })
            ->where('l.academy_id', $academyId)
            ->where('l.course_id', $courseId)
            ->whereRaw(self::countsSql('l'))
            ->selectRaw('count(*) as total, count(p.lesson_id) as done')
            ->first();

        return (int) $left->total > 0 && (int) $left->done >= (int) $left->total;
    }

    /**
     * The learner's average over the course's quizzes: the best result of each, and nothing for one not
     * taken. Null when the course has no quiz, so an average asked of it asks for nothing.
     */
    public static function quizAverage(string $academyId, string $learnerId, string $courseId): ?float
    {
        $average = DB::query()->fromSub(
            DB::table('lessons as l')
                ->where('l.academy_id', $academyId)
                ->where('l.course_id', $courseId)
                ->whereNotNull('l.quiz_id')
                ->whereRaw(QuizPaper::readySql('l.quiz_id'))
                ->distinct()
                ->select('l.quiz_id'),
            'q',
        )->selectRaw('avg(coalesce((select max(a.score) from quiz_attempts a where a.quiz_id = q.quiz_id and a.learner_id = ?), 0)) as average', [$learnerId])
            ->value('average');

        return $average === null ? null : (float) $average;
    }

    /**
     * Whether this course gives certificates now, and the quiz average one takes. `average` is worked
     * out only when one is asked for; it is rounded down, so what is shown never looks like enough
     * when it is not.
     *
     * @return array{offered: bool, needed: ?int, average: ?int, enough: bool}
     */
    public static function terms(string $academyId, string $learnerId, string $courseId): array
    {
        $settings = CertificateSettings::forCourse($academyId, $courseId);
        $needed = $settings->min_quiz_average === null ? null : (int) $settings->min_quiz_average;
        $average = $needed === null ? null : self::quizAverage($academyId, $learnerId, $courseId);

        return [
            'offered' => (bool) $settings->enabled,
            'needed' => $average === null ? null : $needed,
            'average' => $average === null ? null : (int) floor($average),
            'enough' => $average === null || $average >= $needed,
        ];
    }

    /** The certificate the learner has for a course, if any. */
    public static function certificate(string $academyId, string $learnerId, string $courseId): ?object
    {
        return DB::table('course_certificates')
            ->where('academy_id', $academyId)
            ->where('learner_id', $learnerId)
            ->where('course_id', $courseId)
            ->first();
    }

    /**
     * The course's certificate if every lesson that counts is done: the one it has, or a new one when
     * the trainer's own terms are met too. Ending certificates, or asking for more, takes none back.
     */
    public static function issueCertificate(string $academyId, string $learnerId, string $courseId): ?object
    {
        if (! self::finished($academyId, $learnerId, $courseId)) {
            return null;
        }
        $certificate = self::certificate($academyId, $learnerId, $courseId);
        if ($certificate !== null) {
            return $certificate;
        }
        $terms = self::terms($academyId, $learnerId, $courseId);
        if (! $terms['offered'] || ! $terms['enough']) {
            return null;
        }

        $issued = DB::table('course_certificates')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $academyId,
            'learner_id' => $learnerId,
            'course_id' => $courseId,
            'serial' => self::serial(),
        ]);
        $certificate = self::certificate($academyId, $learnerId, $courseId);

        // Told once, by the request that really issued it — not by every later visit to the course.
        if ($issued > 0 && $certificate !== null) {
            self::tell($academyId, $learnerId, $courseId, $certificate);
        }

        return $certificate;
    }

    private static function tell(string $academyId, string $learnerId, string $courseId, object $certificate): void
    {
        $learner = DB::table('learners')->where('id', $learnerId)->first(['full_name', 'email']);
        $course = DB::table('courses')->where('id', $courseId)->first(['title', 'slug']);
        if ($learner === null || $course === null) {
            return;
        }
        app(LmsMail::class)->learner(
            $academyId,
            (string) $learner->email,
            'certificate',
            ['name' => (string) $learner->full_name, 'item' => (string) $course->title],
            ['path' => '/certificate/'.$course->slug, 'facts' => [['serial', (string) $certificate->serial]]],
        );
    }

    /** A readable, unambiguous verification code, e.g. C-7KLM-3QPR-9TVX (no 0/O/1/I). */
    private static function serial(): string
    {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $chunks = [];
        for ($c = 0; $c < 3; $c++) {
            $chunk = '';
            for ($i = 0; $i < 4; $i++) {
                $chunk .= $alphabet[random_int(0, strlen($alphabet) - 1)];
            }
            $chunks[] = $chunk;
        }

        return 'C-'.implode('-', $chunks);
    }
}
