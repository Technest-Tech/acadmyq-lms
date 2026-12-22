<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * An attempt with a beginning (docs/lms/v1 V1-11, step 1): the paper it was opened with, the answers
 * kept while it is being written, one open attempt at a time, and the faults that let a course be
 * finished without its quiz or lost what learners had answered.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'papers']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    Sanctum::actingAs($this->owner);
    $this->courseId = $this->postJson('/api/courses', ['title' => 'Physics'])->json('courseId');
    $this->sectionId = $this->postJson("/api/courses/{$this->courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->lessonId = $this->postJson("/api/courses/{$this->courseId}/lessons", [
        'section_id' => $this->sectionId, 'type' => 'QUIZ', 'title' => 'Final',
    ])->assertCreated()->json('lessonId');
    $this->quizId = paperLesson($this->courseId, $this->lessonId)['quiz_id'];

    paperSave([
        ['prompt' => '2+2?', 'type' => 'SINGLE', 'options' => [
            ['text' => '3'], ['text' => '4', 'is_correct' => true],
        ]],
        ['prompt' => 'Pick the primes', 'type' => 'MULTIPLE', 'options' => [
            ['text' => '2', 'is_correct' => true], ['text' => '3', 'is_correct' => true], ['text' => '4'],
        ]],
    ]);

    $this->postJson("/api/courses/{$this->courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/{$this->courseId}")->json('course.slug');
    $this->code = $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->courseId], 'count' => 1, 'max_redemptions' => 9,
    ])->assertCreated()->json('codes.0.code');
});

function paperLesson(string $courseId, string $lessonId): array
{
    return collect(test()->getJson("/api/courses/{$courseId}")->json('sections'))
        ->flatMap(fn (array $s): array => $s['lessons'])->firstWhere('id', $lessonId);
}

/** Back to the trainer: a learner's token and guard must not follow into the next request. */
function paperAsOwner(): void
{
    app()['auth']->forgetGuards();
    test()->flushHeaders();
    Sanctum::actingAs(test()->owner);
}

/** @param list<array<string,mixed>> $questions */
function paperSave(array $questions, array $meta = []): TestResponse
{
    return test()->putJson('/api/courses/'.test()->courseId.'/quizzes/'.test()->quizId, $meta + ['questions' => $questions]);
}

/** The quiz as the trainer's editor reads it: with the ids a save sends back. */
function paperEditor(): array
{
    return test()->getJson('/api/courses/'.test()->courseId.'/quizzes/'.test()->quizId)->assertOk()->json('questions');
}

/** @return array<string,string> the headers of a learner who holds the course */
function paperLearner(string $email = 'sara@example.com'): array
{
    app()['auth']->forgetGuards();
    $t = test();
    $t->flushHeaders();
    $headers = ['X-Academy' => 'papers'];
    $token = $t->withHeaders($headers)->postJson('/api/learn/auth/register', [
        'full_name' => 'Sara', 'email' => $email, 'password' => 'password123',
    ])->assertCreated()->json('token');
    $auth = $headers + ['Authorization' => "Bearer {$token}"];
    $t->withHeaders($auth)->postJson('/api/learn/redeem', ['code' => $t->code])->assertOk();

    return $auth;
}

function paperAs(array $auth): mixed
{
    app()['auth']->forgetGuards();

    return test()->flushHeaders()->withHeaders($auth);
}

function paperUrl(string $tail = ''): string
{
    return '/api/learn/lessons/'.test()->lessonId.'/quiz'.$tail;
}

function paperStart(array $auth): TestResponse
{
    return paperAs($auth)->postJson(paperUrl('/start'));
}

/**
 * Answers for an opened paper, chosen by the words of each option.
 *
 * @param  array<string,list<string>>  $pick  prompt → option texts
 * @return list<array{question_id:string, selected_option_ids:list<string>}>
 */
function paperAnswers(array $attempt, array $pick): array
{
    return collect($attempt['questions'])
        ->filter(fn (array $q): bool => array_key_exists($q['prompt'], $pick))
        ->map(fn (array $q): array => [
            'question_id' => $q['id'],
            'selected_option_ids' => collect($q['options'])->whereIn('text', $pick[$q['prompt']])->pluck('id')->values()->all(),
        ])->values()->all();
}

/** @param array<string,list<string>> $pick */
function paperSit(array $auth, array $pick): TestResponse
{
    $attempt = paperStart($auth)->assertOk()->json('attempt');

    return paperAs($auth)->postJson(paperUrl('/submit'), [
        'attempt_id' => $attempt['id'], 'answers' => paperAnswers($attempt, $pick),
    ]);
}

const PAPER_RIGHT = ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']];
const PAPER_WRONG = ['2+2?' => ['3'], 'Pick the primes' => ['4']];

// ── a course cannot be finished around its quiz ──────────────────────────────

it('does not let a quiz lesson be ticked off without passing it', function () {
    $auth = paperLearner();

    paperAs($auth)->postJson("/api/learn/lessons/{$this->lessonId}/progress", ['completed' => true])
        ->assertStatus(422)
        ->assertJsonPath('code', 'quiz_not_passed');

    paperAs($auth)->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertOk()->assertJsonPath('progress', []);
    paperAs($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertNotFound();
});

it('keeps what was finished before the rule, and a pass cannot be unticked', function () {
    $auth = paperLearner();
    paperSit($auth, PAPER_RIGHT)->assertOk()->assertJsonPath('passed', true);

    foreach ([['completed' => true], ['completed' => false], ['position_seconds' => 3]] as $sent) {
        paperAs($auth)->postJson("/api/learn/lessons/{$this->lessonId}/progress", $sent)->assertOk();
    }
    paperAs($auth)->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertJsonPath("progress.{$this->lessonId}.status", 'COMPLETED');

    // Completed before this rule existed, with no attempt behind it: it stays theirs.
    $old = paperLearner('old@example.com');
    $this->asAcademy($this->academy);
    DB::table('lesson_progress')->insert([
        'academy_id' => $this->academy, 'course_id' => $this->courseId, 'lesson_id' => $this->lessonId,
        'learner_id' => DB::table('learners')->where('email', 'old@example.com')->value('id'),
        'status' => 'COMPLETED', 'completed_at' => now(),
    ]);
    paperAs($old)->postJson("/api/learn/lessons/{$this->lessonId}/progress", ['completed' => true])->assertOk();
});

// ── another try after a pass ─────────────────────────────────────────────────

it('opens another attempt after a pass while tries are left, and keeps the best score and the pass', function () {
    paperAsOwner();
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}", ['pass_mark' => 50, 'max_attempts' => 3])->assertOk();
    $auth = paperLearner();

    paperSit($auth, ['2+2?' => ['4'], 'Pick the primes' => ['4']])->assertJsonPath('score', 50)->assertJsonPath('passed', true);
    paperAs($auth)->getJson(paperUrl())->assertOk()
        ->assertJsonPath('quiz.passed', true)->assertJsonPath('quiz.can_start', true)->assertJsonPath('attempt', null);

    paperSit($auth, PAPER_RIGHT)->assertJsonPath('score', 100);
    paperSit($auth, PAPER_WRONG)->assertJsonPath('score', 0)->assertJsonPath('passed', false)->assertJsonPath('can_start', false);

    paperAs($auth)->getJson(paperUrl())
        ->assertJsonPath('quiz.best_score', 100)
        ->assertJsonPath('quiz.passed', true)
        ->assertJsonPath('quiz.can_start', false);
    paperAs($auth)->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertJsonPath("progress.{$this->lessonId}.status", 'COMPLETED');
    paperStart($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_attempts_used');
});

// ── the paper ────────────────────────────────────────────────────────────────

it('hands out the paper without its answers, before and after it is started', function () {
    $auth = paperLearner();

    $closed = paperAs($auth)->getJson(paperUrl())->assertOk();
    expect($closed->json('attempt'))->toBeNull()
        ->and($closed->json('quiz.question_count'))->toBe(2)
        ->and($closed->getContent())->not->toContain('2+2?');

    foreach ([paperStart($auth), paperAs($auth)->getJson(paperUrl())] as $open) {
        expect($open->assertOk()->json('attempt.questions'))->toHaveCount(2)
            ->and($open->getContent())->not->toContain('correct')
            ->and($open->getContent())->not->toContain('paper');
    }
});

it('keeps each answer as it is given, and opens the same paper again', function () {
    $auth = paperLearner();
    $attempt = paperStart($auth)->json('attempt');
    [$first, $second] = paperAnswers($attempt, PAPER_RIGHT);

    paperAs($auth)->putJson(paperUrl('/answers'), ['attempt_id' => $attempt['id'], 'answers' => [$first]])->assertOk();
    paperAs($auth)->putJson(paperUrl('/answers'), ['attempt_id' => $attempt['id'], 'answers' => [$second]])->assertOk();

    // Another device, or the page loaded again: the same attempt, with what was already chosen.
    $again = paperStart($auth)->assertOk();
    expect($again->json('attempt.id'))->toBe($attempt['id'])
        ->and($again->json("attempt.answers.{$first['question_id']}.selected_option_ids"))->toBe($first['selected_option_ids']);
    $read = paperAs($auth)->getJson(paperUrl())->assertOk();
    expect($read->json("attempt.answers.{$second['question_id']}.selected_option_ids"))->toBe($second['selected_option_ids'])
        // Opened, not used: only a paper that was handed in counts.
        ->and($read->json('quiz.attempts_used'))->toBe(0);

    // Handing it in with nothing new grades what was kept.
    paperAs($auth)->postJson(paperUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => []])
        ->assertOk()->assertJsonPath('score', 100);
});

it('lets nobody write in a paper that is handed in, or in somebody else\'s', function () {
    $auth = paperLearner();
    $attempt = paperStart($auth)->json('attempt');
    $right = paperAnswers($attempt, PAPER_RIGHT);
    $wrong = paperAnswers($attempt, PAPER_WRONG);

    $other = paperLearner('other@example.com');
    paperAs($other)->putJson(paperUrl('/answers'), ['attempt_id' => $attempt['id'], 'answers' => $wrong])->assertStatus(422);
    paperAs($other)->postJson(paperUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => $wrong])->assertStatus(422);

    paperAs($auth)->postJson(paperUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => $wrong])
        ->assertOk()->assertJsonPath('score', 0);
    paperAs($auth)->putJson(paperUrl('/answers'), ['attempt_id' => $attempt['id'], 'answers' => $right])
        ->assertStatus(422)->assertJsonPath('code', 'quiz_attempt_closed');

    // The answer to the first send was lost on the way: the same result comes back, and no attempt is used.
    paperAs($auth)->postJson(paperUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => $right])
        ->assertOk()->assertJsonPath('score', 0)->assertJsonPath('attempts_used', 1);
});

// ── changing a quiz loses nobody's paper ─────────────────────────────────────

it('keeps what learners answered when the trainer changes the quiz', function () {
    paperSit(paperLearner(), PAPER_RIGHT)->assertOk();

    paperAsOwner();
    $editor = paperEditor();
    $editor[0]['prompt'] = 'Two and two?';
    $editor[0]['options'][] = ['text' => '5', 'is_correct' => false];
    $added = ['prompt' => '3+3?', 'type' => 'SINGLE', 'options' => [['text' => '6', 'is_correct' => true], ['text' => '7']]];
    // The second question is dropped, a new one takes its place.
    paperSave([$added, $editor[0]])->assertOk();

    $after = paperEditor();
    expect(array_column($after, 'prompt'))->toBe(['3+3?', 'Two and two?'])
        ->and($after[1]['id'])->toBe($editor[0]['id'])
        ->and(array_column($after[1]['options'], 'text'))->toBe(['3', '4', '5'])
        ->and($after[1]['options'][1]['id'])->toBe($editor[0]['options'][1]['id']);

    $this->asAcademy($this->academy);
    expect(DB::table('quiz_answers')->count())->toBe(2);

    // The question that stayed keeps its record; the new one starts empty; the dropped one is gone.
    $stats = collect($this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk()->json('questions'))->keyBy('prompt');
    expect($stats->keys()->all())->toBe(['3+3?', 'Two and two?'])
        ->and($stats['Two and two?']['correct_rate'])->toBe(100)
        ->and($stats['3+3?']['attempts'])->toBe(0);
});

it('grades a paper by the questions it was opened with', function () {
    $auth = paperLearner();
    $attempt = paperStart($auth)->json('attempt');

    paperAsOwner();
    $editor = paperEditor();
    // The right answer moves, the other question goes, and the pass mark goes up.
    $editor[0]['options'][0]['is_correct'] = true;
    $editor[0]['options'][1]['is_correct'] = false;
    paperSave([$editor[0]], ['pass_mark' => 100])->assertOk();

    paperAs($auth)->postJson(paperUrl('/submit'), [
        'attempt_id' => $attempt['id'],
        'answers' => paperAnswers($attempt, ['2+2?' => ['4'], 'Pick the primes' => ['2']]),
    ])->assertOk()->assertJsonPath('score', 50)->assertJsonPath('passed', false);

    // The next paper is the new quiz.
    paperSit($auth, ['2+2?' => ['3']])->assertOk()->assertJsonPath('score', 100);
});

it('refuses a question or an answer that is not of this quiz', function () {
    paperAsOwner();
    $other = $this->postJson("/api/courses/{$this->courseId}/quizzes", ['title' => 'Other'])->json('quizId');
    $this->putJson("/api/courses/{$this->courseId}/quizzes/{$other}", ['questions' => paperStripIds(paperEditor())])->assertOk();
    $foreign = $this->getJson("/api/courses/{$this->courseId}/quizzes/{$other}")->json('questions.0');

    paperSave([$foreign])->assertStatus(422)->assertJsonValidationErrors('questions.0.id');

    $mine = paperEditor();
    $mine[0]['options'][0]['id'] = $foreign['options'][0]['id'];
    paperSave($mine)->assertStatus(422)->assertJsonValidationErrors('questions.0.options.0.id');
    expect(array_column(paperEditor(), 'prompt'))->toBe(['2+2?', 'Pick the primes']);
});

/** @param list<array<string,mixed>> $questions */
function paperStripIds(array $questions): array
{
    return array_map(fn (array $q): array => [
        'options' => array_map(fn (array $o): array => ['id' => null] + $o, $q['options']),
        'id' => null,
    ] + $q, $questions);
}

it('tells a page that never opened a paper to open one, and uses up no attempt', function () {
    $auth = paperLearner();
    $attempt = paperStart(paperLearner('b@example.com'))->json('attempt');

    // An older page sends its answers with no attempt behind them.
    paperAs($auth)->postJson(paperUrl('/submit'), ['answers' => paperAnswers($attempt, PAPER_RIGHT)])
        ->assertStatus(422)->assertJsonPath('code', 'quiz_changed');
    paperAs($auth)->getJson(paperUrl())->assertJsonPath('quiz.attempts_used', 0);
});

// ── a quiz with no questions ─────────────────────────────────────────────────

it('neither blocks a course nor sells it on a quiz that has no questions yet', function () {
    paperAsOwner();
    $reading = $this->postJson("/api/courses/{$this->courseId}/lessons", [
        'section_id' => $this->sectionId, 'type' => 'TEXT', 'title' => 'Reading', 'body' => 'Notes',
    ])->json('lessonId');
    paperSave([])->assertOk();
    $empty = $this->postJson('/api/courses', ['title' => 'Nothing yet'])->json('courseId');
    $section = $this->postJson("/api/courses/{$empty}/sections", ['title' => 'One'])->json('sectionId');
    $this->postJson("/api/courses/{$empty}/lessons", ['section_id' => $section, 'type' => 'QUIZ', 'title' => 'Quiz'])->assertCreated();
    $this->postJson("/api/courses/{$empty}/publish", ['status' => 'PUBLISHED'])
        ->assertStatus(422)->assertJsonPath('code', 'course_content_not_ready');

    $auth = paperLearner();
    paperAs($auth)->getJson(paperUrl())->assertOk()->assertJsonPath('quiz.question_count', 0)->assertJsonPath('quiz.can_start', false);
    paperStart($auth)->assertStatus(422)->assertJsonPath('code', 'quiz_empty');

    // Everything there is to study is done: the course is finished.
    paperAs($auth)->postJson("/api/learn/lessons/{$reading}/progress", ['completed' => true])->assertOk();
    paperAs($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk();
    paperAs($auth)->getJson('/api/learn/my-courses')->assertJsonPath('courses.0.lesson_count', 1);
});

// ── the old papers ───────────────────────────────────────────────────────────

it('shows the score of an attempt from before papers were kept', function () {
    $auth = paperLearner();
    $this->asAcademy($this->academy);
    DB::table('quiz_attempts')->insert([
        'academy_id' => $this->academy, 'quiz_id' => $this->quizId, 'score' => 80, 'passed' => true, 'submitted_at' => now(),
        'learner_id' => DB::table('learners')->where('email', 'sara@example.com')->value('id'),
    ]);

    paperAs($auth)->getJson(paperUrl())->assertOk()
        ->assertJsonPath('quiz.best_score', 80)->assertJsonPath('quiz.passed', true)->assertJsonPath('quiz.attempts_used', 1);
});

// ── two at the same moment ───────────────────────────────────────────────────

it('holds a second start at the lock until the first request is done, so the limit cannot be passed', function () {
    $auth = paperLearner();
    $learnerId = (string) DB::table('learners')->where('email', 'sara@example.com')->value('id');
    $this->asAcademy($this->academy);

    // A lone unique index would let a count read before the other commit through: the database says one
    // open attempt, and the lock says one request at a time.
    $row = ['academy_id' => $this->academy, 'quiz_id' => $this->quizId, 'learner_id' => $learnerId,
        'paper' => json_encode(['pass_mark' => 60, 'questions' => []])];
    DB::table('quiz_attempts')->insert($row);
    DB::beginTransaction();
    expect(fn () => DB::table('quiz_attempts')->insert($row))->toThrow(QueryException::class);
    DB::rollBack();

    $locks = fn (): int => (int) DB::selectOne("select count(*) as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()")->n;
    $before = $locks();
    paperAs($auth)->postJson(paperUrl('/start'))->assertOk();
    expect($locks())->toBe($before + 1);
});
