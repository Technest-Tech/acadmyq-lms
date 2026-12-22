<?php

declare(strict_types=1);

namespace Tests\Concerns;

use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;

/**
 * A course site with one quiz lesson, its trainer, and learners who take it (docs/lms/v1 V1-11).
 *
 * Needs CreatesTenantData, CreatesAuthUsers and InteractsWithTenancy beside it. Call
 * {@see openQuizSite()} in beforeEach.
 */
trait SitsQuizzes
{
    public string $academy;

    public mixed $owner;

    public string $courseId;

    public string $sectionId;

    public string $lessonId;

    public string $quizId;

    public string $slug;

    public string $code;

    /** Two questions, one point each: "2+2?" (4) and "Pick the primes" (2 and 3). */
    public const RIGHT = ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']];

    public const HALF = ['2+2?' => ['4'], 'Pick the primes' => ['4']];

    public const WRONG = ['2+2?' => ['3'], 'Pick the primes' => ['4']];

    public function openQuizSite(string $subdomain = 'papers'): void
    {
        $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => $subdomain]);
        $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
        $this->asTrainer();

        $this->courseId = $this->postJson('/api/courses', ['title' => 'Physics'])->json('courseId');
        $this->sectionId = $this->postJson("/api/courses/{$this->courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
        $this->lessonId = $this->postJson("/api/courses/{$this->courseId}/lessons", [
            'section_id' => $this->sectionId, 'type' => 'QUIZ', 'title' => 'Final',
        ])->assertCreated()->json('lessonId');
        $this->quizId = collect($this->getJson("/api/courses/{$this->courseId}")->json('sections.0.lessons'))
            ->firstWhere('id', $this->lessonId)['quiz_id'];

        $this->saveQuiz(['questions' => [
            ['prompt' => '2+2?', 'type' => 'SINGLE', 'options' => [
                ['text' => '3'], ['text' => '4', 'is_correct' => true],
            ]],
            ['prompt' => 'Pick the primes', 'type' => 'MULTIPLE', 'options' => [
                ['text' => '2', 'is_correct' => true], ['text' => '3', 'is_correct' => true], ['text' => '4'],
            ]],
        ]])->assertOk();

        $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
        $this->slug = $this->getJson("/api/courses/{$this->courseId}")->json('course.slug');
        $this->code = $this->postJson('/api/courses/codes/batch', [
            'course_ids' => [$this->courseId], 'count' => 1, 'max_redemptions' => 20,
        ])->assertCreated()->json('codes.0.code');
        $this->subdomain = $subdomain;
    }

    public string $subdomain = 'papers';

    /** Back to the trainer: a learner's token and guard must not follow into the next request. */
    public function asTrainer(mixed $user = null): static
    {
        app()['auth']->forgetGuards();
        $this->flushHeaders();
        Sanctum::actingAs($user ?? $this->owner);

        return $this;
    }

    /** @param array<string,mixed> $data the quiz's settings, and `questions` when they change */
    public function saveQuiz(array $data): TestResponse
    {
        return $this->asTrainer()->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", $data);
    }

    /** The quiz as the trainer's editor reads it. @return array<string,mixed> */
    public function readQuiz(): array
    {
        return $this->asTrainer()->getJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}")->assertOk()->json();
    }

    /** @return array<string,string> the headers of a new learner who holds the course */
    public function joinAs(string $email = 'sara@example.com', string $name = 'Sara'): array
    {
        app()['auth']->forgetGuards();
        $this->flushHeaders();
        $headers = ['X-Academy' => $this->subdomain];
        $token = $this->withHeaders($headers)->postJson('/api/learn/auth/register', [
            'full_name' => $name, 'email' => $email, 'password' => 'password123',
        ])->assertCreated()->json('token');
        $auth = $headers + ['Authorization' => "Bearer {$token}"];
        $this->withHeaders($auth)->postJson('/api/learn/redeem', ['code' => $this->code])->assertOk();

        return $auth;
    }

    /** @param array<string,string> $auth */
    public function asLearner(array $auth): static
    {
        app()['auth']->forgetGuards();
        $this->flushHeaders();

        return $this->withHeaders($auth);
    }

    public function quizUrl(string $tail = ''): string
    {
        return "/api/learn/lessons/{$this->lessonId}/quiz{$tail}";
    }

    /** @param array<string,string> $auth */
    public function quizState(array $auth): TestResponse
    {
        return $this->asLearner($auth)->getJson($this->quizUrl());
    }

    /** @param array<string,string> $auth */
    public function openPaper(array $auth): TestResponse
    {
        return $this->asLearner($auth)->postJson($this->quizUrl('/start'));
    }

    /**
     * Answers for an opened paper: the options of each question by their words.
     *
     * @param  array<string,mixed>  $attempt
     * @param  array<string,list<string>>  $pick  prompt → option texts
     * @return list<array<string,mixed>>
     */
    public function answersFor(array $attempt, array $pick): array
    {
        return collect($attempt['questions'])
            ->filter(fn (array $q): bool => array_key_exists($q['prompt'], $pick))
            ->map(fn (array $q): array => [
                'question_id' => $q['id'],
                'selected_option_ids' => collect($q['options'])->whereIn('text', $pick[$q['prompt']])->pluck('id')->values()->all(),
            ])->values()->all();
    }

    /**
     * Open a paper, answer it, hand it in.
     *
     * @param  array<string,string>  $auth
     * @param  array<string,list<string>>  $pick
     */
    public function sit(array $auth, array $pick): TestResponse
    {
        $attempt = $this->openPaper($auth)->assertOk()->json('attempt');

        return $this->asLearner($auth)->postJson($this->quizUrl('/submit'), [
            'attempt_id' => $attempt['id'], 'answers' => $this->answersFor($attempt, $pick),
        ]);
    }

    /** @param array<string,string> $auth */
    public function readPaper(array $auth, string $attemptId): TestResponse
    {
        return $this->asLearner($auth)->getJson($this->quizUrl("/attempts/{$attemptId}"));
    }
}
