<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * LMS phase 4 — quizzes & certificates (docs/lms/04). Builder (staff), server-side grading (learner,
 * answers never leaked), attempt limits, and course-completion certificates.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $lmsPlan = DB::table('plans')->where('code', 'LMS_BASIC')->value('id');
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'quizsite']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);
    $courseId = $this->postJson('/api/courses', ['title' => 'Math'])->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');

    // A normal lesson (so full-course completion needs more than the quiz) + a QUIZ lesson.
    $this->textLessonId = $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Reading', 'body' => '# Notes',
    ])->assertCreated()->json('lessonId');
    $this->quizLessonId = $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'QUIZ', 'title' => 'Quiz 1',
    ])->assertCreated()->json('lessonId');

    // The QUIZ lesson auto-created an empty quiz — find its id and fill it in.
    $lessons = collect($this->getJson("/api/courses/{$courseId}")->json('sections.0.lessons'));
    $this->quizId = $lessons->firstWhere('type', 'QUIZ')['quiz_id'];
    expect($this->quizId)->toBeString();

    $this->putJson("/api/courses/{$courseId}/quizzes/{$this->quizId}", [
        'pass_mark' => 60,
        'questions' => [
            ['prompt' => '2+2?', 'type' => 'SINGLE', 'points' => 1, 'options' => [
                ['text' => '3'], ['text' => '4', 'is_correct' => true], ['text' => '5'],
            ]],
            ['prompt' => 'Pick the primes', 'type' => 'MULTIPLE', 'points' => 1, 'options' => [
                ['text' => '2', 'is_correct' => true], ['text' => '3', 'is_correct' => true], ['text' => '4'],
            ]],
        ],
    ])->assertOk();

    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->courseId = $courseId;
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');
    $this->code = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$courseId], 'count' => 1, 'max_redemptions' => 5,
    ])->assertCreated()->json('codes.0.code');

    app()['auth']->forgetGuards();
});

/** Register a learner + redeem the course code; returns the auth headers. */
function enrolledLearner(string $email): array
{
    $t = test();
    $headers = ['X-Academy' => 'quizsite'];
    $token = $t->withHeaders($headers)->postJson('/api/learn/auth/register', [
        'full_name' => 'Q Learner', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
    $auth = $headers + ['Authorization' => "Bearer {$token}"];
    $t->withHeaders($auth)->postJson('/api/learn/redeem', ['code' => test()->code])->assertOk();

    return $auth;
}

/** Open a paper, choose options by their text per prompt, hand it in. @param array<string,list<string>> $pick */
function takeQuiz(array $auth, string $lessonId, array $pick): TestResponse
{
    $t = test();
    $started = $t->withHeaders($auth)->postJson("/api/learn/lessons/{$lessonId}/quiz/start");
    if ($started->status() !== 200) {
        return $started;
    }
    $answers = [];
    foreach ($started->json('attempt.questions') as $q) {
        $want = $pick[$q['prompt']] ?? [];
        $selected = [];
        foreach ($q['options'] as $opt) {
            if (in_array($opt['text'], $want, true)) {
                $selected[] = $opt['id'];
            }
        }
        $answers[] = ['question_id' => $q['id'], 'selected_option_ids' => $selected];
    }

    return $t->withHeaders($auth)->postJson("/api/learn/lessons/{$lessonId}/quiz/submit", [
        'attempt_id' => $started->json('attempt.id'), 'answers' => $answers,
    ]);
}

// ── builder validation ───────────────────────────────────────────────────────
it('rejects a SINGLE question without exactly one correct option', function () {
    Sanctum::actingAs($this->owner);
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", [
        'questions' => [
            ['prompt' => 'bad', 'type' => 'SINGLE', 'options' => [
                ['text' => 'a', 'is_correct' => true], ['text' => 'b', 'is_correct' => true],
            ]],
        ],
    ])->assertStatus(422);
});

// ── the learner NEVER sees which option is correct ───────────────────────────
it('serves the quiz to an enrolled learner without the correct-answer flags', function () {
    $auth = enrolledLearner('a@example.com');
    $this->withHeaders($auth)->postJson("/api/learn/lessons/{$this->quizLessonId}/quiz/start")->assertOk();
    $quiz = $this->withHeaders($auth)->getJson("/api/learn/lessons/{$this->quizLessonId}/quiz")->assertOk();

    $options = collect($quiz->json('attempt.questions'))->flatMap(fn ($q) => $q['options']);
    expect($options)->not->toBeEmpty();
    $options->each(fn ($o) => expect(array_key_exists('is_correct', $o))->toBeFalse());
    expect($quiz->json('quiz.pass_mark'))->toBe(60);
});

// ── enrollment gates the quiz ────────────────────────────────────────────────
it('refuses the quiz to a learner who is not enrolled', function () {
    $headers = ['X-Academy' => 'quizsite'];
    $token = $this->withHeaders($headers)->postJson('/api/learn/auth/register', [
        'full_name' => 'NoEnroll', 'email' => 'no@example.com', 'password' => 'password123',
    ])->json('token');

    $this->withHeaders($headers + ['Authorization' => "Bearer {$token}"])
        ->getJson("/api/learn/lessons/{$this->quizLessonId}/quiz")->assertStatus(403);
});

// ── server-side grading: correct → pass, partial → all-or-nothing fail ────────
it('grades server-side and marks the lesson complete on a pass', function () {
    $auth = enrolledLearner('pass@example.com');

    $res = takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();
    expect($res->json('score'))->toBe(100);
    expect($res->json('passed'))->toBeTrue();

    // The QUIZ lesson now reads back COMPLETED in the player payload.
    $content = $this->withHeaders($auth)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk();
    expect($content->json("progress.{$this->quizLessonId}.status"))->toBe('COMPLETED');
});

it('scores per-question all-or-nothing (a partial MULTIPLE earns nothing)', function () {
    $auth = enrolledLearner('partial@example.com');

    // Q1 right (1pt), Q2 partially right → 0 → 50% → below the 60 pass mark.
    $res = takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['4'], 'Pick the primes' => ['2']])->assertOk();
    expect($res->json('score'))->toBe(50);
    expect($res->json('passed'))->toBeFalse();
});

// ── attempt limit ────────────────────────────────────────────────────────────
it('enforces max_attempts', function () {
    Sanctum::actingAs($this->owner);
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", ['max_attempts' => 1])->assertOk();
    app()['auth']->forgetGuards();

    $auth = enrolledLearner('once@example.com');
    takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['3']])->assertOk();               // attempt 1 (fail)
    takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])
        ->assertStatus(422);                                                            // attempt 2 refused
});

// ── the trainer saves the quiz while a learner has it open ───────────────────
it('refuses answers to questions the trainer has replaced, and uses up no attempt', function () {
    $auth = enrolledLearner('midway@example.com');
    // A page from before attempts had a beginning: it sends answers with no attempt behind them.
    $this->asAcademy($this->academy);
    $answers = DB::table('quiz_questions')->where('quiz_id', $this->quizId)->orderBy('position')->get(['id'])
        ->map(fn (object $q): array => ['id' => $q->id, 'options' => DB::table('quiz_options')->where('question_id', $q->id)->get(['id'])->map(fn (object $o): array => (array) $o)->all()])
        ->map(fn (array $q): array => ['question_id' => $q['id'], 'selected_option_ids' => [$q['options'][0]['id']]])
        ->all();

    app()['auth']->forgetGuards();
    $this->flushHeaders();
    Sanctum::actingAs($this->owner);
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", [
        'max_attempts' => 1,
        'questions' => [
            ['prompt' => '3+3?', 'type' => 'SINGLE', 'points' => 1, 'options' => [
                ['text' => '6', 'is_correct' => true], ['text' => '7'],
            ]],
        ],
    ])->assertOk();
    app()['auth']->forgetGuards();

    $this->withHeaders($auth)
        ->postJson("/api/learn/lessons/{$this->quizLessonId}/quiz/submit", ['answers' => $answers])
        ->assertStatus(422)
        ->assertJsonPath('code', 'quiz_changed');

    // Their one attempt is still theirs, on the new questions.
    $this->withHeaders($auth)->getJson("/api/learn/lessons/{$this->quizLessonId}/quiz")
        ->assertOk()->assertJsonPath('quiz.attempts_used', 0);
    takeQuiz($auth, $this->quizLessonId, ['3+3?' => ['6']])->assertOk()->assertJsonPath('passed', true);
});

// ── staff: the cross-course listing ──────────────────────────────────────────
it('lists every quiz across courses with its counts', function () {
    $auth = enrolledLearner('list@example.com');
    takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();
    app()['auth']->forgetGuards();

    Sanctum::actingAs($this->owner);
    $row = collect($this->getJson('/api/courses/quizzes')->assertOk()->json('quizzes'))
        ->firstWhere('id', $this->quizId);

    expect($row)->not->toBeNull();
    expect($row['course_title'])->toBe('Math');
    expect($row['lesson_title'])->toBe('Quiz 1');   // resolved through lessons.quiz_id
    expect($row['question_count'])->toBe(2);
    expect($row['total_points'])->toBe(2);
    expect($row['attempt_count'])->toBe(1);
    expect($row['learner_count'])->toBe(1);
    expect($row['passed_count'])->toBe(1);
    expect($row['avg_score'])->toBe(100);
});

// ── staff: results, and the per-question rate agreeing with the score ────────
it('reports attempts and a per-question correct-rate that matches grading', function () {
    // One learner aces it; another gets Q1 right and the MULTIPLE partially wrong (all-or-nothing → 50%).
    // forgetGuards between them: the `learner` guard caches its user, so without it the second
    // token resolves back to the first learner and both attempts land on one account.
    takeQuiz(enrolledLearner('ace@example.com'), $this->quizLessonId,
        ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();
    app()['auth']->forgetGuards();
    takeQuiz(enrolledLearner('half@example.com'), $this->quizLessonId,
        ['2+2?' => ['4'], 'Pick the primes' => ['2']])->assertOk();
    app()['auth']->forgetGuards();

    Sanctum::actingAs($this->owner);
    $res = $this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk();

    expect($res->json('quiz.course_title'))->toBe('Math');
    expect($res->json('summary.attempts'))->toBe(2);
    expect($res->json('summary.learners'))->toBe(2);
    expect($res->json('summary.passed'))->toBe(1);           // only the 100% run cleared the 60 mark
    expect($res->json('summary.avg_score'))->toBe(75);       // (100 + 50) / 2
    expect($res->json('summary.best_score'))->toBe(100);
    expect($res->json('summary.worst_score'))->toBe(50);
    expect($res->json('attempts_truncated'))->toBeFalse();
    expect($res->json('attempts'))->toHaveCount(2);

    // Both got "2+2?" right; only one got the MULTIPLE fully right — the same all-or-nothing rule
    // grading uses, so these rates reconcile with the 100 / 50 scores above.
    $byPrompt = collect($res->json('questions'))->keyBy('prompt');
    expect($byPrompt['2+2?']['correct_rate'])->toBe(100);
    expect($byPrompt['Pick the primes']['correct_count'])->toBe(1);
    expect($byPrompt['Pick the primes']['correct_rate'])->toBe(50);
});

it('says which kind of lesson a quiz belongs to, in the list and beside its results', function () {
    Sanctum::actingAs($this->owner);
    $ownQuestions = $this->postJson("/api/courses/{$this->courseId}/lessons/{$this->textLessonId}/questions")
        ->assertSuccessful()->json('quizId');

    $quizzes = collect($this->getJson('/api/courses/quizzes')->assertOk()->json('quizzes'))->keyBy('id');
    expect($quizzes[$this->quizId]['lesson_type'])->toBe('QUIZ')
        ->and($quizzes[$ownQuestions]['lesson_type'])->toBe('TEXT');

    $this->getJson("/api/courses/quizzes/{$ownQuestions}/results")->assertOk()
        ->assertJsonPath('quiz.lesson_title', 'Reading')
        ->assertJsonPath('quiz.lesson_type', 'TEXT');
});

it('does not list the quiz of a course that was deleted', function () {
    Sanctum::actingAs($this->owner);
    expect(collect($this->getJson('/api/courses/quizzes')->assertOk()->json('quizzes'))->pluck('id'))->toContain($this->quizId);

    // Its "edit" would open a course that is not there any more.
    $this->deleteJson("/api/courses/{$this->courseId}")->assertOk();
    $this->getJson('/api/courses/quizzes')->assertOk()->assertJsonCount(0, 'quizzes');
});

it('counts a question over the attempts made since it was written, not over older ones that never saw it', function () {
    takeQuiz(enrolledLearner('before@example.com'), $this->quizLessonId,
        ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();
    app()['auth']->forgetGuards();
    Sanctum::actingAs($this->owner);
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", ['questions' => [
        ['prompt' => '3+3?', 'type' => 'SINGLE', 'options' => [
            ['text' => '6', 'is_correct' => true], ['text' => '7', 'is_correct' => false],
        ]],
    ]])->assertOk();

    $res = $this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk();
    expect($res->json('summary.attempts'))->toBe(1);
    expect($res->json('questions.0.attempts'))->toBe(0);
    expect($res->json('questions.0.correct_rate'))->toBeNull();

    app()['auth']->forgetGuards();
    takeQuiz(enrolledLearner('after@example.com'), $this->quizLessonId, ['3+3?' => ['6']])->assertOk();
    app()['auth']->forgetGuards();
    Sanctum::actingAs($this->owner);
    $res = $this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk();
    expect($res->json('questions.0.attempts'))->toBe(1);
    expect($res->json('questions.0.correct_rate'))->toBe(100);
});

it('hides quiz results from another academy', function () {
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS']);
    Sanctum::actingAs($this->makeUser($other, 'ACADEMY_OWNER'));

    $this->getJson('/api/courses/quizzes')->assertOk()->assertJsonCount(0, 'quizzes');
    $this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertNotFound();
});

// ── certificate on full course completion ────────────────────────────────────
it('issues a certificate once every lesson is complete', function () {
    $auth = enrolledLearner('cert@example.com');

    // No certificate before completion.
    $this->withHeaders($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertNotFound();

    // Pass the quiz — but the TEXT lesson is still incomplete, so no certificate yet.
    $quizRes = takeQuiz($auth, $this->quizLessonId, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();
    expect($quizRes->json('certificate'))->toBeNull();

    // Complete the last lesson → the certificate is issued in that response.
    $progress = $this->withHeaders($auth)
        ->postJson("/api/learn/lessons/{$this->textLessonId}/progress", ['completed' => true])
        ->assertOk();
    expect($progress->json('certificate.serial'))->toBeString();

    // And the certificate endpoint now returns it.
    $cert = $this->withHeaders($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk();
    expect($cert->json('serial'))->toStartWith('C-');
    expect($cert->json('course_title'))->toBe('Math');
    expect($cert->json('learner_name'))->toBe('Q Learner');
});
