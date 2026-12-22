<?php

declare(strict_types=1);

use App\Support\ClientDeleted;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * After a paper is handed in (docs/lms/v1 V1-11, step 2): when a learner may see the right answers,
 * and what the trainer can read, give and take back.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->openQuizSite();
});

/** Put an explanation on the first question, and the quiz's settings beside it. */
function explained(array $settings = []): void
{
    $questions = test()->readQuiz()['questions'];
    $questions[0]['explanation'] = 'Two and two make four.';
    test()->saveQuiz($settings + ['questions' => $questions])->assertOk();
}

function learnerId(string $email = 'sara@example.com'): string
{
    test()->asAcademy(test()->academy);

    return (string) DB::table('learners')->where('email', $email)->value('id');
}

// ── the learner ──────────────────────────────────────────────────────────────

it('shows a new quiz\'s answers once it is passed or the tries are over', function () {
    expect($this->readQuiz()['quiz']['show_answers'])->toBe('AFTER_DONE');
    explained(['max_attempts' => 2]);

    $auth = $this->joinAs();
    $first = $this->sit($auth, $this::WRONG)->assertOk()->assertJsonPath('can_review', false)->json('attempt_id');
    $hidden = $this->readPaper($auth, $first)->assertStatus(403)->assertJsonPath('code', 'quiz_answers_hidden');
    expect($hidden->getContent())->not->toContain('make four');

    $this->sit($auth, $this::WRONG)->assertOk()->assertJsonPath('can_review', true);
    $paper = $this->readPaper($auth, $first)->assertOk();
    expect($paper->json('attempt.score'))->toBe(0)
        ->and($paper->json('attempt.questions.0.explanation'))->toBe('Two and two make four.')
        ->and($paper->json('attempt.questions.0.is_correct'))->toBeFalse()
        ->and($paper->json('attempt.questions.0.options'))->toMatchArray([
            ['correct' => false, 'chosen' => true] + $paper->json('attempt.questions.0.options.0'),
            ['correct' => true, 'chosen' => false] + $paper->json('attempt.questions.0.options.1'),
        ]);

    // A pass opens them too, with a try still left.
    $quick = $this->joinAs('quick@example.com');
    $this->sit($quick, $this::RIGHT)->assertJsonPath('can_review', true);
    $this->quizState($quick)->assertJsonPath('quiz.can_review', true)->assertJsonPath('attempts.0.has_paper', true);
});

it('never shows them when the trainer said never, whatever happened', function () {
    explained(['show_answers' => 'NEVER', 'max_attempts' => 1]);
    $auth = $this->joinAs();
    $attempt = $this->sit($auth, $this::RIGHT)->assertJsonPath('can_review', false)->json('attempt_id');

    $this->readPaper($auth, $attempt)->assertStatus(403);
    expect($this->quizState($auth)->assertJsonPath('quiz.can_review', false)->getContent())->not->toContain('make four');
});

it('shows them after each attempt when that is chosen, and closes them while a paper is open', function () {
    explained(['show_answers' => 'AFTER_ATTEMPT']);
    $auth = $this->joinAs();
    $first = $this->sit($auth, $this::WRONG)->assertJsonPath('can_review', true)->json('attempt_id');
    $this->readPaper($auth, $first)->assertOk();

    $this->openPaper($auth)->assertOk();
    $this->readPaper($auth, $first)->assertStatus(403)->assertJsonPath('code', 'quiz_answers_hidden');
    $this->quizState($auth)->assertJsonPath('quiz.can_review', false);
});

it('sends no explanation with a paper that is being written', function () {
    explained(['show_answers' => 'AFTER_ATTEMPT']);
    $auth = $this->joinAs();
    foreach ([$this->openPaper($auth), $this->quizState($auth)] as $answer) {
        expect($answer->assertOk()->getContent())->not->toContain('make four')->not->toContain('explanation')->not->toContain('correct');
    }
});

it('opens nobody else\'s paper, and says so for one that was never kept', function () {
    explained(['show_answers' => 'AFTER_ATTEMPT']);
    $mine = $this->sit($this->joinAs(), $this::WRONG)->json('attempt_id');
    $other = $this->joinAs('omar@example.com', 'Omar');
    $this->sit($other, $this::WRONG);
    $this->readPaper($other, $mine)->assertNotFound();

    $this->asAcademy($this->academy);
    DB::table('quiz_attempts')->where('id', $mine)->update(['paper' => null]);
    $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$mine}")->assertOk()
        ->assertJsonPath('attempt.has_paper', false)->assertJsonPath('attempt.score', 0)->assertJsonPath('attempt.questions', []);
});

// ── the trainer ──────────────────────────────────────────────────────────────

it('opens any learner\'s paper for the trainer, as it was marked', function () {
    explained(['show_answers' => 'NEVER']);
    $attempt = $this->sit($this->joinAs(), $this::HALF)->json('attempt_id');

    // The quiz changes afterwards; the paper does not.
    $questions = $this->readQuiz()['questions'];
    $questions[0]['prompt'] = 'Something else?';
    $this->saveQuiz(['questions' => [$questions[0]]])->assertOk();

    $paper = $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attempt}")->assertOk();
    expect($paper->json('attempt.learner.name'))->toBe('Sara')
        ->and($paper->json('attempt.score'))->toBe(50)
        ->and($paper->json('attempt.attempts_used'))->toBe(1)
        ->and(array_column($paper->json('attempt.questions'), 'prompt'))->toBe(['2+2?', 'Pick the primes'])
        ->and(array_column($paper->json('attempt.questions'), 'is_correct'))->toBe([true, false])
        ->and(array_column($paper->json('attempt.questions'), 'points_earned'))->toBe([1, 0]);

    $teacher = $this->makeUser($this->academy, 'TEACHER');
    $this->asTrainer($teacher)->getJson("/api/courses/quizzes/attempts/{$attempt}")->assertForbidden();

    $elsewhere = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS']);
    $stranger = $this->makeUser($elsewhere, 'ACADEMY_OWNER');
    $this->asTrainer($stranger)->getJson("/api/courses/quizzes/attempts/{$attempt}")->assertNotFound();
    $this->asTrainer($stranger)->deleteJson("/api/courses/quizzes/attempts/{$attempt}")->assertNotFound();
});

it('gives one learner another try, and nobody else', function () {
    $this->saveQuiz(['max_attempts' => 1])->assertOk();
    $auth = $this->joinAs();
    $other = $this->joinAs('omar@example.com', 'Omar');
    $this->sit($auth, $this::WRONG)->assertJsonPath('can_start', false);
    $this->sit($other, $this::WRONG)->assertJsonPath('can_start', false);
    $sara = learnerId();

    $this->asTrainer()->postJson("/api/courses/quizzes/{$this->quizId}/learners/{$sara}/extra-attempt")
        ->assertOk()->assertJsonPath('attempts_left', 1)->assertJsonPath('max_attempts', 2);

    $this->openPaper($other)->assertStatus(422)->assertJsonPath('code', 'quiz_attempts_used');
    $this->sit($auth, $this::RIGHT)->assertOk()->assertJsonPath('passed', true)->assertJsonPath('can_start', false);
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('audit_log')->where('action', 'quiz.extra_attempt')->count())->toBe(1);
});

it('has no extra try to give where there is no limit, or to a stranger', function () {
    $this->joinAs();
    $sara = learnerId();
    $this->asTrainer()->postJson("/api/courses/quizzes/{$this->quizId}/learners/{$sara}/extra-attempt")->assertStatus(422);
    $this->saveQuiz(['max_attempts' => 1]);
    $this->asTrainer()->postJson("/api/courses/quizzes/{$this->quizId}/learners/".fake()->uuid().'/extra-attempt')->assertNotFound();
});

it('deletes an attempt with its answers, gives the try back, and leaves what was earned', function () {
    $this->saveQuiz(['max_attempts' => 1])->assertOk();
    $auth = $this->joinAs();
    $attempt = $this->sit($auth, $this::RIGHT)->json('attempt_id');

    $this->asTrainer()->deleteJson("/api/courses/quizzes/attempts/{$attempt}")->assertOk();
    $this->asAcademy($this->academy);
    expect(DB::table('quiz_attempts')->count())->toBe(0)->and(DB::table('quiz_answers')->count())->toBe(0);

    $this->quizState($auth)->assertJsonPath('quiz.attempts_used', 0)->assertJsonPath('quiz.can_start', true);
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk();
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertJsonPath("progress.{$this->lessonId}.status", 'COMPLETED');

    $this->asAcademy($this->academy);
    expect(collect(ClientDeleted::list($this->academy)['log'])->firstWhere('action', 'quiz_attempt.delete')['label'] ?? null)->toBe('Sara');
});

it('asks for course.manage to give or delete', function () {
    $this->saveQuiz(['max_attempts' => 1])->assertOk();
    $attempt = $this->sit($this->joinAs(), $this::WRONG)->json('attempt_id');
    $sara = learnerId();
    $teacher = $this->makeUser($this->academy, 'TEACHER');

    $this->asTrainer($teacher)->deleteJson("/api/courses/quizzes/attempts/{$attempt}")->assertForbidden();
    $this->asTrainer($teacher)->postJson("/api/courses/quizzes/{$this->quizId}/learners/{$sara}/extra-attempt")->assertForbidden();
});

it('lists a learner\'s quizzes in their window, and every attempt for the file', function () {
    $this->saveQuiz(['max_attempts' => 2])->assertOk();
    $auth = $this->joinAs();
    $this->sit($auth, $this::WRONG);
    $this->sit($auth, $this::RIGHT);

    $quizzes = $this->asTrainer()->getJson('/api/courses/learners/'.learnerId())->assertOk()->json('quizzes');
    expect($quizzes)->toHaveCount(1)
        ->and($quizzes[0]['title'])->toBe('Final')
        ->and($quizzes[0]['course_title'])->toBe('Physics')
        ->and($quizzes[0]['attempts_left'])->toBe(0)
        ->and($quizzes[0]['passed'])->toBeTrue()
        ->and(array_column($quizzes[0]['attempts'], 'score'))->toBe([100, 0]);

    $file = $this->asTrainer()->getJson("/api/courses/quizzes/{$this->quizId}/attempts")->assertOk();
    expect($file->json('attempts'))->toHaveCount(2)
        ->and($file->json('attempts.0.learner_email'))->toBe('sara@example.com')
        ->and($file->json('truncated'))->toBeFalse();
});
