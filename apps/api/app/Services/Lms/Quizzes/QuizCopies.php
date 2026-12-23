<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * A quiz written once and used again (docs/lms/v1 V1-11, step 6): the whole of it copied to another
 * course, or its questions copied into the bank.
 *
 * A copy is a new quiz with new questions. Nothing ties it to the first one, so each is changed and
 * answered by itself. Files are not copied: both name the same stored file, which stays while either does.
 */
final class QuizCopies
{
    /** What a quiz is set to that a copy takes with it. When it opens and closes is the first one's own. */
    private const SETTINGS = [
        'kind', 'pass_mark', 'max_attempts', 'show_answers', 'duration_minutes', 'retry_wait_minutes',
        'shuffle_questions', 'shuffle_options', 'partial_credit', 'one_by_one',
    ];

    /**
     * Copy the quiz to a course as a quiz lesson at the end of its last unit. Call it inside a transaction.
     *
     * @param  object  $quiz  its `quizzes` row
     * @return array{quizId: string, lessonId: string}
     */
    public static function toCourse(string $academyId, object $quiz, string $courseId): array
    {
        $title = trim((string) $quiz->title) ?: (string) (DB::table('lessons')->where('academy_id', $academyId)
            ->where('quiz_id', $quiz->id)->orderBy('created_at')->value('title') ?? 'Quiz');

        $quizId = (string) Str::uuid();
        DB::table('quizzes')->insert([
            'id' => $quizId, 'academy_id' => $academyId, 'course_id' => $courseId, 'title' => $title,
        ] + array_intersect_key((array) $quiz, array_flip(self::SETTINGS)));

        foreach (QuizPaper::questions($academyId, (string) $quiz->id) as $place => $question) {
            QuizQuestions::write($academyId, QuizQuestions::asNew($question), ['quiz_id' => $quizId, 'position' => $place]);
        }
        DB::table('quiz_draws')->insertUsing(
            ['academy_id', 'quiz_id', 'category_id', 'difficulty', 'take', 'position'],
            DB::table('quiz_draws')->where('academy_id', $academyId)->where('quiz_id', $quiz->id)
                ->selectRaw('academy_id, ?::uuid, category_id, difficulty, take, position', [$quizId]),
        );

        $sectionId = DB::table('course_sections')->where('academy_id', $academyId)->where('course_id', $courseId)
            ->orderByDesc('position')->orderByDesc('created_at')->value('id');
        if ($sectionId === null) {
            // A course that has nothing yet: the quiz needs somewhere to be.
            $sectionId = (string) Str::uuid();
            DB::table('course_sections')->insert([
                'id' => $sectionId, 'academy_id' => $academyId, 'course_id' => $courseId, 'title' => $title, 'position' => 0,
            ]);
        }
        $lessonId = (string) Str::uuid();
        DB::table('lessons')->insert([
            'id' => $lessonId, 'academy_id' => $academyId, 'course_id' => $courseId, 'section_id' => $sectionId,
            'title' => $title, 'type' => 'QUIZ', 'quiz_id' => $quizId,
            'position' => (int) DB::table('lessons')->where('section_id', $sectionId)->max('position') + 1,
        ]);

        return ['quizId' => $quizId, 'lessonId' => $lessonId];
    }

    /**
     * Copy the quiz's own questions into the bank, but for the ones whose words it already has. Call it
     * inside a transaction.
     *
     * @return array{added: int, skipped: int}
     */
    public static function toBank(string $academyId, string $quizId, ?string $category): array
    {
        $inBank = QuizBank::prompts($academyId);
        $new = [];
        $skipped = 0;
        foreach (QuizPaper::questions($academyId, $quizId) as $question) {
            $key = QuizBank::key($question['prompt']);
            if (isset($inBank[$key])) {
                $skipped++;

                continue;
            }
            $inBank[$key] = true;
            $new[] = QuizQuestions::asNew($question) + ['category' => $category];
        }
        QuizBank::add($academyId, $new);

        return ['added' => count($new), 'skipped' => $skipped];
    }
}
