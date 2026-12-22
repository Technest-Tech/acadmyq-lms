<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * A paper that was handed in, read back: what was asked, what was answered, what was right.
 *
 * The trainer may always read it. Whether a learner may is decided before calling this
 * ({@see QuizAttempts::review()}): it holds every right answer.
 */
final class QuizReview
{
    /**
     * @param  object  $attempt  a submitted `quiz_attempts` row
     * @return array<string,mixed>
     */
    public static function present(string $academyId, object $attempt): array
    {
        $paper = $attempt->paper === null ? null : json_decode((string) $attempt->paper, true, 512, JSON_THROW_ON_ERROR);
        $answers = DB::table('quiz_answers')
            ->where('academy_id', $academyId)->where('attempt_id', $attempt->id)
            ->get(['question_id', 'selected_option_ids', 'response', 'is_correct', 'points_earned'])
            ->keyBy('question_id');

        return self::line($attempt) + [
            'started_at' => Carbon::parse($attempt->started_at)->utc()->toIso8601String(),
            'pass_mark' => $paper['pass_mark'] ?? null,
            'questions' => array_map(
                fn (array $question): array => self::question($question, $answers[$question['id']] ?? null),
                $paper['questions'] ?? [],
            ),
        ];
    }

    /**
     * One attempt in a list. An attempt from before papers were kept has a score and nothing to open.
     *
     * @return array{id: string, score: ?int, passed: bool, submitted_at: ?string, timed_out: bool, has_paper: bool}
     */
    public static function line(object $attempt): array
    {
        return [
            'id' => (string) $attempt->id,
            'score' => $attempt->score !== null ? (int) $attempt->score : null,
            'passed' => (bool) $attempt->passed,
            'submitted_at' => $attempt->submitted_at !== null
                ? Carbon::parse($attempt->submitted_at)->utc()->toIso8601String()
                : null,
            'timed_out' => self::timedOut($attempt),
            'has_paper' => (bool) ($attempt->has_paper ?? $attempt->paper !== null),
        ];
    }

    /** Did its time hand it in, and not its learner? */
    public static function timedOut(object $attempt): bool
    {
        return $attempt->expires_at !== null && $attempt->submitted_at !== null
            && Carbon::parse($attempt->submitted_at)->greaterThanOrEqualTo(Carbon::parse($attempt->expires_at));
    }

    /** @return array<string,mixed> */
    private static function question(array $question, ?object $answer): array
    {
        $chosen = $answer === null ? [] : (json_decode((string) $answer->selected_option_ids, true) ?: []);

        return [
            'id' => $question['id'],
            'prompt' => $question['prompt'],
            'type' => $question['type'],
            'points' => $question['points'],
            // A whole number prints as one: 1, not 1.0.
            'points_earned' => 0 + round((float) ($answer->points_earned ?? 0), 2),
            'is_correct' => (bool) ($answer->is_correct ?? false),
            'explanation' => $question['explanation'] ?? null,
            'media' => QuizPaper::media($question['media'] ?? null),
            // Of a question without options: what was asked, given and right, part by part.
            'parts' => QuestionGrader::parts($question, json_decode((string) ($answer->response ?? 'null'), true)),
            'tolerance' => $question['tolerance'] ?? null,
            'options' => array_map(fn (array $o): array => [
                'id' => $o['id'],
                'text' => $o['text'],
                'media' => QuizPaper::media($o['media'] ?? null),
                'correct' => $o['correct'],
                'chosen' => in_array($o['id'], $chosen, true),
            ], $question['options']),
        ];
    }
}
