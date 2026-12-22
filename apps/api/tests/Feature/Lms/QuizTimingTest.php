<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * A quiz's clock and its order (docs/lms/v1 V1-11, step 3): how long a paper stays open, when the quiz
 * opens and closes, how soon a learner may try again, what is shuffled, and half marks.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Carbon::setTestNow('2026-12-22 10:00:00');
    $this->openQuizSite();
});
afterEach(fn () => Carbon::setTestNow());

/** Keep answers on an open paper without handing it in. */
function keep(array $auth, array $attempt, array $pick)
{
    return test()->asLearner($auth)->putJson(test()->quizUrl('/answers'), [
        'attempt_id' => $attempt['id'], 'answers' => test()->answersFor($attempt, $pick),
    ]);
}

function hand(array $auth, array $attempt, array $pick)
{
    return test()->asLearner($auth)->postJson(test()->quizUrl('/submit'), [
        'attempt_id' => $attempt['id'], 'answers' => test()->answersFor($attempt, $pick),
    ]);
}

// ── the timer ────────────────────────────────────────────────────────────────

it('counts the time on the server, from the start of the paper', function () {
    $this->saveQuiz(['duration_minutes' => 30])->assertOk();
    $auth = $this->joinAs();
    $this->quizState($auth)->assertJsonPath('quiz.duration_minutes', 30);

    $this->openPaper($auth)->assertOk()
        ->assertJsonPath('attempt.seconds_left', 1800)
        ->assertJsonPath('attempt.expires_at', '2026-12-22T10:30:00+00:00');

    $this->travel(600_000 + 400)->milliseconds();
    // Another device, and the same clock: 1199.6 seconds are left, and no page may think it is less.
    $this->quizState($auth)->assertJsonPath('attempt.seconds_left', 1200);
    // A longer time is for papers opened from now on.
    $this->saveQuiz(['duration_minutes' => 90])->assertOk();
    $this->quizState($auth)->assertJsonPath('attempt.seconds_left', 1200);
});

it('hands in what was kept when the time ends, and takes nothing after it', function () {
    $this->saveQuiz(['duration_minutes' => 30])->assertOk();
    $auth = $this->joinAs();
    $attempt = $this->openPaper($auth)->json('attempt');
    keep($auth, $attempt, ['2+2?' => ['4']])->assertOk();

    $this->travel(31)->minutes();
    keep($auth, $attempt, $this::RIGHT)->assertStatus(422)->assertJsonPath('code', 'quiz_time_over');
    hand($auth, $attempt, $this::RIGHT)->assertOk()
        ->assertJsonPath('score', 50)
        ->assertJsonPath('timed_out', true);

    // It ended when its time ended, not when somebody looked.
    $this->quizState($auth)->assertJsonPath('attempts.0.submitted_at', '2026-12-22T10:30:00+00:00')
        ->assertJsonPath('attempts.0.timed_out', true);
});

it('takes the paper the page sends as the clock reaches zero, however long that takes to arrive', function () {
    $this->saveQuiz(['duration_minutes' => 30])->assertOk();
    $auth = $this->joinAs();
    $attempt = $this->openPaper($auth)->json('attempt');

    $this->travel(30 * 60 + 5)->seconds();
    hand($auth, $attempt, $this::RIGHT)->assertOk()->assertJsonPath('score', 100)->assertJsonPath('timed_out', true);
    $this->quizState($auth)->assertJsonPath('attempts.0.submitted_at', '2026-12-22T10:30:00+00:00');
});

it('closes a paper left in a closed browser when its learner comes back', function () {
    $this->saveQuiz(['duration_minutes' => 30])->assertOk();
    $auth = $this->joinAs();
    keep($auth, $this->openPaper($auth)->json('attempt'), $this::RIGHT)->assertOk();

    $this->travel(2)->hours();
    $this->quizState($auth)
        ->assertJsonPath('attempt', null)
        ->assertJsonPath('quiz.passed', true)
        ->assertJsonPath('quiz.attempts_used', 1);
    // The lesson and the course were finished by it, as by any pass.
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk();
});

it('closes it when the trainer looks first, on the results, in the file and in the learner\'s window', function (string $page) {
    $this->saveQuiz(['duration_minutes' => 30])->assertOk();
    $auth = $this->joinAs();
    keep($auth, $this->openPaper($auth)->json('attempt'), $this::HALF)->assertOk();
    $this->travel(2)->hours();

    $this->asAcademy($this->academy);
    $learner = DB::table('learners')->where('email', 'sara@example.com')->value('id');
    $read = $this->asTrainer()->getJson(str_replace(['{quiz}', '{learner}'], [$this->quizId, $learner], $page))->assertOk();
    $attempt = $read->json('attempts.0') ?? $read->json('quizzes.0.attempts.0');
    expect($attempt)->toMatchArray(['score' => 50, 'timed_out' => true, 'submitted_at' => '2026-12-22T10:30:00+00:00']);
})->with(['/api/courses/quizzes/{quiz}/results', '/api/courses/quizzes/{quiz}/attempts', '/api/courses/learners/{learner}']);

it('leaves a paper without a time open for as long as it takes', function () {
    $auth = $this->joinAs();
    $attempt = $this->openPaper($auth)->assertJsonPath('attempt.expires_at', null)->assertJsonPath('attempt.seconds_left', null)->json('attempt');
    $this->travel(20)->days();
    $this->quizState($auth)->assertJsonPath('attempt.id', $attempt['id']);
    hand($auth, $attempt, $this::RIGHT)->assertOk()->assertJsonPath('timed_out', false);
});

// ── the dates ────────────────────────────────────────────────────────────────

it('opens and closes by the academy\'s clock', function () {
    // Cairo is two hours ahead of UTC in December: 14:00 there is 12:00 here.
    $this->saveQuiz(['opens_at' => '2026-12-22T14:00', 'closes_at' => '2026-12-22T16:00'])->assertOk();
    expect($this->readQuiz()['quiz'])->toMatchArray(['opens_at' => '2026-12-22T14:00', 'closes_at' => '2026-12-22T16:00']);
    $auth = $this->joinAs();

    $this->quizState($auth)
        ->assertJsonPath('quiz.blocked', 'NOT_OPEN')
        ->assertJsonPath('quiz.can_start', false)
        ->assertJsonPath('quiz.opens_at', '2026-12-22T12:00:00+00:00')
        ->assertJsonPath('quiz.starts_in', 7200);
    $this->openPaper($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_not_open_yet');

    Carbon::setTestNow('2026-12-22 12:00:00');
    $this->quizState($auth)->assertJsonPath('quiz.blocked', null)->assertJsonPath('quiz.can_start', true)
        ->assertJsonPath('quiz.starts_in', null);

    Carbon::setTestNow('2026-12-22 14:00:00');
    $this->quizState($auth)->assertJsonPath('quiz.blocked', 'CLOSED')->assertJsonPath('quiz.can_start', false);
    $this->openPaper($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_closed');
});

it('lets whoever started before the closing finish their own time', function () {
    $this->saveQuiz(['duration_minutes' => 30, 'closes_at' => '2026-12-22T12:10'])->assertOk();
    $auth = $this->joinAs();
    $attempt = $this->openPaper($auth)->assertJsonPath('attempt.seconds_left', 1800)->json('attempt');

    $this->travel(20)->minutes();
    $this->quizState($auth)->assertJsonPath('attempt.id', $attempt['id'])->assertJsonPath('quiz.can_start', true);
    hand($auth, $attempt, $this::RIGHT)->assertOk()->assertJsonPath('score', 100)->assertJsonPath('can_start', false);
});

it('ends an untimed paper at the closing, and moves it when the trainer moves the closing', function () {
    $this->saveQuiz(['closes_at' => '2026-12-22T13:00'])->assertOk();
    $auth = $this->joinAs();
    $attempt = $this->openPaper($auth)->assertJsonPath('attempt.expires_at', '2026-12-22T11:00:00+00:00')->json('attempt');

    $this->saveQuiz(['closes_at' => '2026-12-22T15:00'])->assertOk();
    $this->travel(2)->hours();
    $this->quizState($auth)->assertJsonPath('attempt.expires_at', '2026-12-22T13:00:00+00:00');
    keep($auth, $attempt, $this::RIGHT)->assertOk();

    // No closing any more: the paper has no end either.
    $this->saveQuiz(['closes_at' => null])->assertOk();
    $this->quizState($auth)->assertJsonPath('attempt.expires_at', null);
    // Closed on the spot: what was kept is handed in now.
    $this->saveQuiz(['closes_at' => '2026-12-22T13:00'])->assertOk();
    $this->travel(1)->minutes();
    $this->quizState($auth)->assertJsonPath('attempt', null)->assertJsonPath('quiz.best_score', 100)
        ->assertJsonPath('attempts.0.submitted_at', '2026-12-22T12:00:00+00:00');
});

it('refuses a closing that is not after the opening, whichever of the two is sent', function () {
    $this->saveQuiz(['opens_at' => '2026-12-22T14:00', 'closes_at' => '2026-12-22T14:00'])->assertStatus(422)->assertJsonValidationErrors('closes_at');
    $this->saveQuiz(['opens_at' => '2026-12-22T14:00'])->assertOk();
    $this->saveQuiz(['closes_at' => '2026-12-22T13:00', 'pass_mark' => 10])->assertStatus(422)->assertJsonValidationErrors('closes_at');
    expect($this->readQuiz()['quiz'])->toMatchArray(['closes_at' => null, 'pass_mark' => 60]);
    $this->saveQuiz(['opens_at' => 'tomorrow'])->assertStatus(422)->assertJsonValidationErrors('opens_at');
});

// ── between two tries ────────────────────────────────────────────────────────

it('holds the next try until the wait is over', function () {
    $this->saveQuiz(['retry_wait_minutes' => 60, 'show_answers' => 'NEVER'])->assertOk();
    $auth = $this->joinAs();
    $this->sit($auth, $this::WRONG)->assertOk()
        ->assertJsonPath('can_start', false)
        ->assertJsonPath('retry_at', '2026-12-22T11:00:00+00:00');

    $this->travel(59)->minutes();
    $this->quizState($auth)->assertJsonPath('quiz.blocked', 'WAIT')->assertJsonPath('quiz.can_start', false)
        ->assertJsonPath('quiz.retry_at', '2026-12-22T11:00:00+00:00');
    $this->openPaper($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_wait');

    $this->travel(1)->minutes();
    $this->quizState($auth)->assertJsonPath('quiz.blocked', null)->assertJsonPath('quiz.retry_at', null);
    $this->openPaper($auth)->assertOk();
});

it('says the tries are over and not that there is a wait, when both are true', function () {
    $this->saveQuiz(['retry_wait_minutes' => 60, 'max_attempts' => 1])->assertOk();
    $auth = $this->joinAs();
    $this->sit($auth, $this::WRONG)->assertOk()->assertJsonPath('retry_at', null);
    $this->quizState($auth)->assertJsonPath('quiz.blocked', null)->assertJsonPath('quiz.can_start', false);
    $this->openPaper($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_attempts_used');
});

it('shows the answers once nobody can try again because the quiz has closed', function () {
    $this->saveQuiz(['show_answers' => 'AFTER_DONE', 'closes_at' => '2026-12-22T13:00'])->assertOk();
    $auth = $this->joinAs();
    $this->sit($auth, $this::WRONG)->assertOk()->assertJsonPath('can_review', false);
    $this->travel(61)->minutes();
    $this->quizState($auth)->assertJsonPath('quiz.can_review', true);
});

// ── the order ────────────────────────────────────────────────────────────────

/** Ten questions of eight options each, and one true or false. */
function longQuiz(): array
{
    $questions = array_map(fn (int $n): array => [
        'prompt' => "Q{$n}", 'type' => 'SINGLE',
        'options' => array_map(fn (int $o): array => ['text' => "O{$o}", 'is_correct' => $o === 1], range(1, 8)),
    ], range(1, 10));
    $questions[] = ['prompt' => 'Q11', 'type' => 'TRUE_FALSE', 'options' => [['text' => 'True', 'is_correct' => true], ['text' => 'False']]];

    return $questions;
}

it('gives each paper its own order, and keeps it for that paper', function () {
    $this->saveQuiz(['shuffle_questions' => true, 'shuffle_options' => true, 'questions' => longQuiz()])->assertOk();
    $auth = $this->joinAs();
    $orders = [];
    $trueFalse = [];
    for ($i = 0; $i < 6; $i++) {
        $attempt = $this->openPaper($auth)->json('attempt');
        $orders['questions'][] = implode(',', array_column($attempt['questions'], 'prompt'));
        foreach ($attempt['questions'] as $q) {
            $texts = implode(',', array_column($q['options'], 'text'));
            $q['prompt'] === 'Q11' ? $trueFalse[] = $texts : $orders['options'][] = $texts;
        }
        expect($this->quizState($auth)->json('attempt.questions'))->toBe($attempt['questions']);
        // Marked by what was chosen, wherever it stood.
        hand($auth, $attempt, array_fill_keys(array_map(fn (int $n): string => "Q{$n}", range(1, 10)), ['O1']) + ['Q11' => ['True']])
            ->assertJsonPath('score', 100);
    }
    expect(count(array_unique($orders['questions'])))->toBeGreaterThan(1)
        ->and(count(array_unique($orders['options'])))->toBeGreaterThan(1)
        ->and(array_unique($trueFalse))->toBe(['True,False']);
});

it('keeps the trainer\'s order when nothing is shuffled', function () {
    $this->saveQuiz(['questions' => longQuiz()])->assertOk();
    $attempt = $this->openPaper($this->joinAs())->json('attempt');
    expect(array_column($attempt['questions'], 'prompt'))->toBe(array_map(fn (int $n): string => "Q{$n}", range(1, 11)))
        ->and(array_column($attempt['questions'][0]['options'], 'text'))->toBe(array_map(fn (int $n): string => "O{$n}", range(1, 8)));
});

// ── half marks ───────────────────────────────────────────────────────────────

it('gives part of the points for part of the answer only where the trainer asked for it', function () {
    $auth = $this->joinAs();
    $part = ['2+2?' => ['3'], 'Pick the primes' => ['2']];
    $this->sit($auth, $part)->assertJsonPath('score', 0);

    $before = $this->openPaper($auth)->json('attempt');
    $this->saveQuiz(['partial_credit' => true])->assertOk();
    // A paper is marked as it was opened.
    hand($auth, $before, $part)->assertJsonPath('score', 0);

    // One of the two primes: half of one point out of two.
    $id = $this->sit($auth, $part)->assertJsonPath('score', 25)->json('attempt_id');
    // A wrong choice takes a right one back, and never less than nothing.
    $this->sit($auth, ['2+2?' => ['3'], 'Pick the primes' => ['2', '4']])->assertJsonPath('score', 0);
    $this->sit($auth, ['2+2?' => ['3'], 'Pick the primes' => ['4']])->assertJsonPath('score', 0);
    $this->sit($auth, $this::RIGHT)->assertJsonPath('score', 100);

    $question = $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$id}")->json('attempt.questions.1');
    expect($question)->toMatchArray(['points_earned' => 0.5, 'is_correct' => false]);
});

// ── the settings ─────────────────────────────────────────────────────────────

it('keeps every setting, changes only what is sent, and tells the learner\'s page how to draw it', function () {
    $new = $this->readQuiz()['quiz'];
    expect($new)->toMatchArray([
        'duration_minutes' => null, 'opens_at' => null, 'closes_at' => null, 'retry_wait_minutes' => null,
        'shuffle_questions' => false, 'shuffle_options' => false, 'partial_credit' => false, 'one_by_one' => false,
    ]);
    $set = [
        'duration_minutes' => 45, 'opens_at' => '2026-12-20T09:00', 'closes_at' => '2027-01-05T21:30', 'retry_wait_minutes' => 1440,
        'shuffle_questions' => true, 'shuffle_options' => true, 'partial_credit' => true, 'one_by_one' => true,
    ];
    $this->saveQuiz($set)->assertOk();
    $this->saveQuiz(['pass_mark' => 80])->assertOk();
    expect($this->readQuiz()['quiz'])->toMatchArray($set + ['pass_mark' => 80]);
    $this->quizState($this->joinAs())->assertJsonPath('quiz.one_by_one', true);

    foreach (['duration_minutes' => 0, 'retry_wait_minutes' => -1, 'one_by_one' => 'maybe'] as $field => $bad) {
        $this->saveQuiz([$field => $bad])->assertStatus(422)->assertJsonValidationErrors($field);
    }
});
