<?php

declare(strict_types=1);

use App\Jobs\SendLmsMailJob;
use App\Jobs\SendLmsWhatsAppJob;
use App\Services\ModuleBilling;
use App\Support\Lms\StorageSweep;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * V1-11 step 5 — questions a person marks (a long answer, files), and assignments (docs/lms/v1).
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('lms_media');
    config(['lms.media.disk' => 'lms_media', 'filesystems.disks.lms_media.driver' => 'local']);
    Queue::fake([SendLmsMailJob::class, SendLmsWhatsAppJob::class]);
    $this->openQuizSite();
    $this->learner = $this->joinAs();
});

const PICK = ['prompt' => '2+2?', 'type' => 'SINGLE', 'options' => [['text' => '3'], ['text' => '4', 'is_correct' => true]]];
const ESSAY = ['prompt' => 'Why is the sky blue?', 'type' => 'LONG', 'points' => 4, 'explanation' => 'Rayleigh scattering.'];
const HOMEWORK = ['prompt' => 'Upload your notebook', 'type' => 'FILE', 'points' => 5, 'spec' => ['kinds' => ['IMAGE', 'PDF'], 'max_files' => 2]];

/** Real first bytes: the kind is read from the content, not from the name. */
const PDF = "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n";

/** Make the quiz ask only these, and open a paper on it. */
function v5Open(array $questions, array $settings = []): array
{
    test()->saveQuiz($settings + ['questions' => $questions])->assertOk();

    return test()->openPaper(test()->learner)->assertOk()->json('attempt');
}

/** The id of the question that asks this. */
function v5Id(array $attempt, array $question): string
{
    return collect($attempt['questions'])->firstWhere('prompt', $question['prompt'])['id'];
}

/** An answer to one question of the paper. */
function v5Answer(array $attempt, array $question, mixed $response): array
{
    $asked = collect($attempt['questions'])->firstWhere('prompt', $question['prompt']);

    return ['question_id' => $asked['id']] + (is_array($response)
        ? ['selected_option_ids' => collect($asked['options'])->whereIn('text', $response)->pluck('id')->values()->all()]
        : ['response' => $response]);
}

function v5Submit(array $attempt, array $answers, ?array $who = null): TestResponse
{
    return test()->asLearner($who ?? test()->learner)->postJson(test()->quizUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => $answers]);
}

function v5Upload(array $attempt, array $question, UploadedFile $file, ?array $who = null): TestResponse
{
    return test()->asLearner($who ?? test()->learner)->post(test()->quizUrl('/files'), [
        'attempt_id' => $attempt['id'], 'question_id' => v5Id($attempt, $question), 'file' => $file,
    ], ['Accept' => 'application/json']);
}

function v5Png(string $name = 'page 1.png'): UploadedFile
{
    return UploadedFile::fake()->image($name, 20, 20);
}

/** A real file, not a fake one: a fake says it is what its name says, and what it holds is the point here. */
function v5File(string $name, string $content): UploadedFile
{
    $path = tempnam(sys_get_temp_dir(), 'v5');
    file_put_contents($path, $content);

    return new UploadedFile($path, $name, null, null, true);
}

/** @param array<string, array{0: float|int, 1?: ?string}> $marks by the question's words */
function v5Grade(string $attemptId, array $marks): TestResponse
{
    $paper = test()->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attemptId}")->assertOk()->json('attempt');

    return test()->asTrainer()->putJson("/api/courses/quizzes/attempts/{$attemptId}/marks", ['marks' => collect($marks)
        ->map(fn (array $mark, string $prompt): array => [
            'question_id' => collect($paper['questions'])->firstWhere('prompt', $prompt)['id'], 'points' => $mark[0], 'comment' => $mark[1] ?? null,
        ])->values()->all()]);
}

function v5Mails(string $template): array
{
    return Queue::pushed(SendLmsMailJob::class, fn (SendLmsMailJob $job): bool => $job->notice['template'] === $template)
        ->map(fn (SendLmsMailJob $job): array => $job->notice + ['to' => $job->to])->values()->all();
}

/** The learner's lesson, as the course outline has it. */
function v5LessonDone(): bool
{
    test()->asAcademy(test()->academy);
    $done = DB::table('lesson_progress')->where('lesson_id', test()->lessonId)->where('status', 'COMPLETED')->exists();
    test()->clearTenantContext();

    return $done;
}

// ── handing it in ────────────────────────────────────────────────────────────

it('leaves a paper with a long answer waiting for its trainer, with no mark and no pass', function () {
    $attempt = v5Open([PICK, ESSAY]);
    $essay = "Light scatters.\n\nThe short waves scatter most.";

    $result = v5Submit($attempt, [v5Answer($attempt, PICK, ['4']), v5Answer($attempt, ESSAY, $essay)])->assertOk();
    $result->assertJson(['grading' => 'PENDING', 'score' => null, 'passed' => false, 'can_review' => false, 'can_start' => false, 'certificate' => null]);

    $state = $this->quizState($this->learner)->assertOk()->json();
    expect($state['quiz'])->toMatchArray(['blocked' => 'GRADING', 'can_start' => false, 'passed' => false, 'best_score' => null])
        ->and($state['attempts'][0])->toMatchArray(['grading' => 'PENDING', 'score' => null, 'can_review' => false])
        ->and(v5LessonDone())->toBeFalse();
    $this->openPaper($this->learner)->assertStatus(422)->assertJsonPath('code', 'quiz_in_grading');
    // Nothing of it is shown before it is marked, whatever the setting says.
    $this->saveQuiz(['show_answers' => 'AFTER_ATTEMPT'])->assertOk();
    $this->readPaper($this->learner, $attempt['id'])->assertStatus(403);

    $paper = $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attempt['id']}")->assertOk()->json('attempt');
    $byPrompt = collect($paper['questions'])->keyBy('prompt');
    expect($paper['grading'])->toBe('PENDING')
        ->and($byPrompt[ESSAY['prompt']])->toMatchArray(['text' => $essay, 'points_earned' => null, 'comment' => null])
        ->and($byPrompt[PICK['prompt']])->toMatchArray(['is_correct' => true, 'points_earned' => 1]);
});

it('marks a paper at once when what a person marks was left empty', function () {
    $attempt = v5Open([PICK, ESSAY, HOMEWORK]);

    v5Submit($attempt, [v5Answer($attempt, PICK, ['4']), v5Answer($attempt, ESSAY, "  \n ")])
        ->assertOk()->assertJson(['grading' => null, 'score' => 10, 'passed' => false]);
    $this->asTrainer()->getJson('/api/courses/quizzes/waiting')->assertOk()->assertJsonPath('count', 0);
});

it('keeps a long answer whole, up to its limit', function () {
    $attempt = v5Open([ESSAY]);
    $long = str_repeat('كلمة ', 3000);
    $this->asLearner($this->learner)->putJson($this->quizUrl('/answers'), [
        'attempt_id' => $attempt['id'], 'answers' => [v5Answer($attempt, ESSAY, $long)],
    ])->assertOk();

    expect($this->quizState($this->learner)->json("attempt.answers.{$attempt['questions'][0]['id']}.response"))->toBe(trim($long));
});

it('sends a paper whose time ended to the trainer too', function () {
    $attempt = v5Open([ESSAY], ['duration_minutes' => 10]);
    $this->asLearner($this->learner)->putJson($this->quizUrl('/answers'), [
        'attempt_id' => $attempt['id'], 'answers' => [v5Answer($attempt, ESSAY, 'Half an answer')],
    ])->assertOk();
    $this->travel(11)->minutes();

    $waiting = $this->asTrainer()->getJson('/api/courses/quizzes/waiting')->assertOk();
    expect($waiting->json('count'))->toBe(1)->and($waiting->json('papers.0'))->toMatchArray(['id' => $attempt['id'], 'timed_out' => true]);
});

// ── marking ──────────────────────────────────────────────────────────────────

it('marks the paper from the trainer\'s marks, finishes the lesson and says so to the learner', function () {
    $attempt = v5Open([PICK, ESSAY], ['pass_mark' => 60]);
    v5Submit($attempt, [v5Answer($attempt, PICK, ['4']), v5Answer($attempt, ESSAY, 'It scatters')])->assertOk();

    v5Grade($attempt['id'], [ESSAY['prompt'] => [2.5, 'Name the effect.']])->assertOk()
        ->assertJson(['attempt' => ['grading' => 'DONE', 'score' => 70, 'passed' => true]]);

    $state = $this->quizState($this->learner)->json();
    expect($state['quiz'])->toMatchArray(['passed' => true, 'best_score' => 70, 'blocked' => null])
        ->and($state['attempts'][0])->toMatchArray(['grading' => 'DONE', 'score' => 70, 'passed' => true])
        ->and(v5LessonDone())->toBeTrue()
        ->and(v5Mails('certificate'))->toHaveCount(1);
    $mail = v5Mails('quiz_graded');
    expect($mail)->toHaveCount(1)
        ->and($mail[0]['to'])->toBe('sara@example.com')
        ->and($mail[0]['button']['url'])->toEndWith("/watch/{$this->slug}?lesson={$this->lessonId}")
        ->and(json_encode($mail[0], JSON_UNESCAPED_UNICODE))->toContain('70%');
});

it('tells the learner on WhatsApp too when the trainer turned that on', function () {
    $attempt = v5Open([ESSAY]);
    v5Submit($attempt, [v5Answer($attempt, ESSAY, 'It scatters')])->assertOk();
    $this->asAcademy($this->academy);
    DB::table('learners')->update(['phone' => '01012345678']);
    DB::table('academy_automation_settings')->updateOrInsert(['academy_id' => $this->academy], ['course_messages_enabled' => true]);
    $this->createModuleSubscription($this->academy, 'WHATSAPP');
    $this->clearTenantContext();

    v5Grade($attempt['id'], [ESSAY['prompt'] => [4]])->assertOk();
    Queue::assertPushed(SendLmsWhatsAppJob::class, 1);
});

it('shows the learner the trainer\'s words even where the right answers are not shown', function () {
    $attempt = v5Open([PICK, ESSAY], ['show_answers' => 'NEVER']);
    v5Submit($attempt, [v5Answer($attempt, PICK, ['3']), v5Answer($attempt, ESSAY, 'It scatters')])->assertOk();
    v5Grade($attempt['id'], [ESSAY['prompt'] => [1, 'Name the effect.']])->assertOk();

    expect($this->quizState($this->learner)->json('attempts.0.can_review'))->toBeTrue();
    $paper = $this->readPaper($this->learner, $attempt['id'])->assertOk()->json('attempt');
    expect($paper['questions'])->toHaveCount(1)
        ->and($paper['answers_hidden'])->toBeTrue()
        ->and($paper['questions'][0])->toMatchArray([
            'prompt' => ESSAY['prompt'], 'text' => 'It scatters', 'points_earned' => 1, 'comment' => 'Name the effect.', 'explanation' => null,
        ]);

    $this->saveQuiz(['show_answers' => 'AFTER_ATTEMPT'])->assertOk();
    $paper = $this->readPaper($this->learner, $attempt['id'])->assertOk()->json('attempt');
    expect($paper['questions'])->toHaveCount(2)->and($paper['answers_hidden'])->toBeFalse()
        ->and($paper['questions'][1]['explanation'])->toBe('Rayleigh scattering.');
});

it('refuses marks that do not fit the paper, and marks nothing', function (Closure $marks, string $field) {
    $attempt = v5Open([PICK, ESSAY, HOMEWORK]);
    v5Submit($attempt, [v5Answer($attempt, PICK, ['4']), v5Answer($attempt, ESSAY, 'It scatters')])->assertOk();

    $this->asTrainer()->putJson("/api/courses/quizzes/attempts/{$attempt['id']}/marks", [
        'marks' => $marks(v5Id($attempt, ESSAY), v5Id($attempt, PICK), v5Id($attempt, HOMEWORK)),
    ])->assertStatus(422)->assertJsonValidationErrorFor($field);
    expect($this->asTrainer()->getJson('/api/courses/quizzes/waiting')->json('count'))->toBe(1);
})->with([
    'more than it is worth' => [fn (string $essay) => [['question_id' => $essay, 'points' => 4.5]], 'marks.0.points'],
    'less than nothing' => [fn (string $essay) => [['question_id' => $essay, 'points' => -1]], 'marks.0.points'],
    'no mark' => [fn (string $essay) => [['question_id' => $essay, 'points' => null]], 'marks.0.points'],
    'none' => [fn () => [], 'marks'],
    'a question the quiz marks itself' => [fn (string $essay, string $pick) => [
        ['question_id' => $essay, 'points' => 1], ['question_id' => $pick, 'points' => 1],
    ], 'marks.1.question_id'],
    'one that was left empty' => [fn (string $essay, string $pick, string $homework) => [
        ['question_id' => $essay, 'points' => 1], ['question_id' => $homework, 'points' => 1],
    ], 'marks.1.question_id'],
]);

it('wants every answer marked at once', function () {
    $attempt = v5Open([['prompt' => 'And at sunset?'] + ESSAY, ESSAY]);
    v5Submit($attempt, [v5Answer($attempt, ESSAY, 'It scatters'), v5Answer($attempt, ['prompt' => 'And at sunset?'], 'Redder')])->assertOk();
    v5Grade($attempt['id'], [ESSAY['prompt'] => [4]])->assertStatus(422)->assertJsonValidationErrorFor('marks');
    v5Grade($attempt['id'], [ESSAY['prompt'] => [4], 'And at sunset?' => [2]])->assertOk()->assertJsonPath('attempt.score', 75);
});

it('lets the trainer change a mark, and never takes a finished lesson back', function () {
    $attempt = v5Open([ESSAY]);
    v5Submit($attempt, [v5Answer($attempt, ESSAY, 'It scatters')])->assertOk();
    v5Grade($attempt['id'], [ESSAY['prompt'] => [4]])->assertOk();

    // The same mark with a comment is not news.
    v5Grade($attempt['id'], [ESSAY['prompt'] => [4, 'Well done']])->assertOk();
    expect(v5Mails('quiz_graded'))->toHaveCount(1);

    v5Grade($attempt['id'], [ESSAY['prompt'] => [1]])->assertOk()->assertJson(['attempt' => ['score' => 25, 'passed' => false]]);
    expect(v5Mails('quiz_graded'))->toHaveCount(2)
        ->and(v5LessonDone())->toBeTrue()
        ->and($this->quizState($this->learner)->json('quiz.passed'))->toBeFalse();
});

it('does not take marks for a paper nobody has to mark, or from someone who may not mark', function () {
    $attempt = v5Open([PICK]);
    v5Submit($attempt, [v5Answer($attempt, PICK, ['4'])])->assertOk();
    $this->asTrainer()->putJson("/api/courses/quizzes/attempts/{$attempt['id']}/marks", [
        'marks' => [['question_id' => $attempt['questions'][0]['id'], 'points' => 0]],
    ])->assertStatus(422);

    $teacher = $this->makeUser($this->academy, 'TEACHER');
    $this->asTrainer($teacher)->putJson("/api/courses/quizzes/attempts/{$attempt['id']}/marks", ['marks' => []])->assertForbidden();
    $this->asTrainer($teacher)->getJson('/api/courses/quizzes/waiting')->assertForbidden();
});

// ── the trainer's list ───────────────────────────────────────────────────────

it('lists the papers that wait, the oldest first, and counts them on the dashboard', function () {
    $first = v5Open([ESSAY]);
    v5Submit($first, [v5Answer($first, ESSAY, 'One')])->assertOk();
    $this->travel(5)->minutes();
    $omar = $this->joinAs('omar@example.com', 'Omar');
    $second = $this->openPaper($omar)->assertOk()->json('attempt');
    v5Submit($second, [v5Answer($second, ESSAY, 'Two')], $omar)->assertOk();

    $list = $this->asTrainer()->getJson('/api/courses/quizzes/waiting')->assertOk()->json();
    expect($list['count'])->toBe(2)
        ->and(array_column($list['papers'], 'learner_name'))->toBe(['Sara', 'Omar'])
        ->and($list['papers'][0])->toMatchArray(['quiz_id' => $this->quizId, 'lesson_title' => 'Final', 'course_title' => 'Physics', 'to_mark' => 1]);
    $dashboard = $this->asTrainer()->getJson('/api/courses/dashboard')->assertOk();
    expect($dashboard->json('stats.papers_waiting'))->toBe(2)->and($dashboard->json('attention.papers'))->toBe(2);

    v5Grade($first['id'], [ESSAY['prompt'] => [4]])->assertOk();
    expect($this->asTrainer()->getJson('/api/courses/quizzes/waiting')->json('count'))->toBe(1);

    // A paper that waits is an attempt, and says nothing of who passes yet.
    $row = $this->asTrainer()->getJson('/api/courses/quizzes')->json('quizzes.0');
    expect($row)->toMatchArray(['attempt_count' => 2, 'waiting_count' => 1, 'passed_count' => 1, 'avg_score' => 100]);
    $results = $this->asTrainer()->getJson("/api/courses/quizzes/{$this->quizId}/results")->json();
    expect($results['summary'])->toMatchArray(['attempts' => 2, 'waiting' => 1, 'passed' => 1])
        // Of a question a person marks, how much of its points it earned.
        ->and($results['questions'][0])->toMatchArray(['type' => 'LONG', 'attempts' => 1, 'correct_rate' => 100]);
});

it('emails the trainer the first waiting paper of a quiz each day, not every one', function () {
    $first = v5Open([ESSAY]);
    v5Submit($first, [v5Answer($first, ESSAY, 'One')])->assertOk();
    $omar = $this->joinAs('omar@example.com', 'Omar');
    $second = $this->openPaper($omar)->json('attempt');
    v5Submit($second, [v5Answer($second, ESSAY, 'Two')], $omar)->assertOk();

    $mails = v5Mails('owner_paper_waiting');
    expect($mails)->toHaveCount(1)
        ->and($mails[0]['to'])->toBe($this->owner->email)
        ->and($mails[0]['button']['url'])->toEndWith('/lms/quizzes');

    $this->travel(1)->days();
    $mona = $this->joinAs('mona@example.com', 'Mona');
    $third = $this->openPaper($mona)->json('attempt');
    v5Submit($third, [v5Answer($third, ESSAY, 'Three')], $mona)->assertOk();
    expect(v5Mails('owner_paper_waiting'))->toHaveCount(2);
});

// ── files ────────────────────────────────────────────────────────────────────

it('takes the learner\'s files, counts them in the trainer\'s storage, and opens them for those two only', function () {
    $attempt = v5Open([HOMEWORK]);
    $before = $this->asTrainer()->getJson('/api/courses/dashboard')->json('storage.used_bytes');

    $image = v5Upload($attempt, HOMEWORK, v5Png())->assertCreated()->json('file');
    $pdf = v5Upload($attempt, HOMEWORK, v5File('الواجب.pdf', PDF))->assertCreated()->json('file');
    expect($image)->toMatchArray(['name' => 'page 1.png', 'kind' => 'IMAGE'])->and($pdf)->toMatchArray(['name' => 'الواجب.pdf', 'kind' => 'PDF'])
        ->and($image)->not->toHaveKey('url');
    expect($this->asTrainer()->getJson('/api/courses/dashboard')->json('storage.used_bytes'))->toBe($before + $image['size_bytes'] + $pdf['size_bytes']);

    $question = $attempt['questions'][0]['id'];
    expect($this->quizState($this->learner)->json("attempt.answers.{$question}.files.*.id"))->toBe([$image['id'], $pdf['id']]);

    v5Submit($attempt, [])->assertOk()->assertJsonPath('grading', 'PENDING');
    $files = $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attempt['id']}")->json('attempt.questions.0.files');
    expect(array_column($files, 'id'))->toBe([$image['id'], $pdf['id']]);

    $mine = $this->asLearner($this->learner)->get($this->quizUrl("/files/{$pdf['id']}"))->assertOk();
    expect($mine->headers->get('Content-Type'))->toBe('application/pdf')
        ->and($mine->headers->get('Cache-Control'))->toContain('no-store')
        ->and($mine->headers->get('X-Content-Type-Options'))->toBe('nosniff')
        ->and($mine->streamedContent())->toBe(PDF);
    $this->asTrainer()->get("/api/courses/quizzes/files/{$pdf['id']}")->assertOk();

    // Another learner of the same course, and another academy's trainer.
    $omar = $this->joinAs('omar@example.com', 'Omar');
    $this->asLearner($omar)->getJson($this->quizUrl("/files/{$pdf['id']}"))->assertNotFound();
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'elsewhere']);
    $this->asTrainer($this->makeUser($other, 'ACADEMY_OWNER'))->getJson("/api/courses/quizzes/files/{$pdf['id']}")->assertNotFound();
    app()['auth']->forgetGuards();
    $this->flushHeaders();
    $this->getJson("/api/courses/quizzes/files/{$pdf['id']}")->assertUnauthorized();
});

it('refuses a file it cannot take, in a way the page can word', function (Closure $file, string $code) {
    $attempt = v5Open([['spec' => ['kinds' => ['IMAGE', 'PDF'], 'max_files' => 1]] + HOMEWORK]);
    v5Upload($attempt, HOMEWORK, $file())->assertStatus(422)->assertJsonPath('code', $code);
    expect(Storage::disk('lms_media')->allFiles())->toBe([]);
})->with([
    'a page dressed as a picture' => [fn () => v5File('photo.png', '<html><script>alert(1)</script></html>'), 'quiz_file_type'],
    'a drawing that can carry a script' => [fn () => v5File('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'), 'quiz_file_type'],
    'a kind this question did not ask for' => [fn () => v5File('voice.wav', 'RIFF$'."\0\0\0".'WAVEfmt '."\x10\0\0\0\1\0\1\0\x40\x1f\0\0\x80\x3e\0\0\2\0\x10\0data\0\0\0\0"), 'quiz_file_type'],
    'too big' => [fn () => UploadedFile::fake()->create('scan.pdf', 16 * 1024, 'application/pdf'), 'quiz_file_too_large'],
]);

it('takes sound where the question asks for it', function () {
    $attempt = v5Open([['spec' => ['kinds' => ['AUDIO'], 'max_files' => 1]] + HOMEWORK]);
    $wav = 'RIFF$'."\0\0\0".'WAVEfmt '."\x10\0\0\0\1\0\1\0\x40\x1f\0\0\x80\x3e\0\0\2\0\x10\0data\0\0\0\0";
    v5Upload($attempt, HOMEWORK, v5File('voice.wav', $wav))->assertCreated()->assertJsonPath('file.kind', 'AUDIO');
});

it('stops at the number of files the question takes, and at the end of the paper', function () {
    $attempt = v5Open([['spec' => ['kinds' => ['IMAGE'], 'max_files' => 1]] + HOMEWORK, ESSAY]);
    v5Upload($attempt, ESSAY, v5Png())->assertStatus(422)->assertJsonPath('code', 'quiz_changed');
    v5Upload($attempt, HOMEWORK, v5Png())->assertCreated();
    v5Upload($attempt, HOMEWORK, v5Png())->assertStatus(422)->assertJsonPath('code', 'quiz_files_full');

    v5Submit($attempt, [])->assertOk();
    v5Upload($attempt, HOMEWORK, v5Png())->assertStatus(422)->assertJsonPath('code', 'quiz_attempt_closed');
});

it('refuses a file the trainer has no room for, without the plan\'s numbers', function () {
    $attempt = v5Open([HOMEWORK]);
    $this->asAcademy($this->academy);
    DB::table('media_assets')->insert(['academy_id' => $this->academy, 'kind' => 'VIDEO', 'status' => 'READY', 'size_bytes' => 1024 ** 5]);
    $this->enterAcademyAsSuperAdmin($this->academy);
    app(ModuleBilling::class)->setLimitOverrides($this->academy, 'LMS', ['maxStorageGb' => 1]);
    $this->clearTenantContext();

    $refused = v5Upload($attempt, HOMEWORK, v5Png())->assertStatus(422)->assertJsonPath('code', 'quiz_file_no_room');
    expect($refused->json())->not->toHaveKeys(['limit_bytes', 'used_bytes']);
});

it('removes a file the learner takes back, and those of an attempt or a quiz that is deleted', function () {
    $attempt = v5Open([HOMEWORK]);
    $gone = v5Upload($attempt, HOMEWORK, v5Png())->json('file.id');
    v5Upload($attempt, HOMEWORK, v5Png('page 2.png'))->assertCreated();
    expect(Storage::disk('lms_media')->allFiles())->toHaveCount(2);

    $omar = $this->joinAs('omar@example.com', 'Omar');
    $this->asLearner($omar)->deleteJson($this->quizUrl("/files/{$gone}"))->assertNotFound();
    $this->asLearner($this->learner)->deleteJson($this->quizUrl("/files/{$gone}"))->assertOk();
    expect(Storage::disk('lms_media')->allFiles())->toHaveCount(1);

    v5Submit($attempt, [])->assertOk();
    $kept = $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attempt['id']}")->json('attempt.questions.0.files.0.id');
    // It is part of a paper now.
    $this->asLearner($this->learner)->deleteJson($this->quizUrl("/files/{$kept}"))->assertStatus(422)->assertJsonPath('code', 'quiz_attempt_closed');

    $this->asTrainer()->deleteJson("/api/courses/quizzes/attempts/{$attempt['id']}")->assertOk();
    expect(Storage::disk('lms_media')->allFiles())->toBe([])
        ->and($this->asTrainer()->getJson('/api/courses/dashboard')->json('storage.used_bytes'))->toBe(0);

    $again = $this->openPaper($this->learner)->json('attempt');
    v5Upload($again, HOMEWORK, v5Png())->assertCreated();
    $this->asTrainer()->deleteJson("/api/courses/{$this->courseId}/quizzes/{$this->quizId}")->assertOk();
    expect(Storage::disk('lms_media')->allFiles())->toBe([]);
});

it('is not swept away as a file nothing uses', function () {
    $attempt = v5Open([HOMEWORK]);
    v5Upload($attempt, HOMEWORK, v5Png())->assertCreated();
    $this->travel(60)->days();

    expect(array_column(app(StorageSweep::class)->inspect($this->academy), 'kind'))->not->toContain(StorageSweep::UNUSED_ASSET);
});

// ── writing them, and assignments ────────────────────────────────────────────

it('asks for the kinds of file and how many, and refuses a question without them', function () {
    $this->saveQuiz(['questions' => [HOMEWORK, ESSAY]])->assertOk();
    expect($this->readQuiz()['questions'][0]['spec'])->toBe(['kinds' => ['IMAGE', 'PDF'], 'max_files' => 2])
        ->and($this->readQuiz()['questions'][1]['spec'])->toBeNull();

    $this->saveQuiz(['questions' => [['spec' => ['kinds' => [], 'max_files' => 1]] + HOMEWORK]])
        ->assertStatus(422)->assertJsonValidationErrors('questions.0.spec.kinds');
    $this->saveQuiz(['questions' => [['spec' => ['kinds' => ['VIDEO'], 'max_files' => 1]] + HOMEWORK]])->assertStatus(422);
    $this->saveQuiz(['questions' => [['spec' => ['kinds' => ['PDF'], 'max_files' => 9]] + HOMEWORK]])->assertStatus(422);

    $shown = $this->openPaper($this->learner)->json('attempt.questions.0');
    expect($shown)->toMatchArray(['kinds' => ['IMAGE', 'PDF'], 'max_files' => 2, 'max_mb' => 15]);
});

it('calls a quiz an assignment, with its deadline and another hand-in when allowed', function () {
    $this->saveQuiz(['kind' => 'ASSIGNMENT', 'max_attempts' => 2, 'questions' => [HOMEWORK]])->assertOk();
    expect($this->readQuiz()['quiz']['kind'])->toBe('ASSIGNMENT')
        ->and($this->quizState($this->learner)->json('quiz.kind'))->toBe('ASSIGNMENT')
        ->and($this->asTrainer()->getJson('/api/courses/quizzes')->json('quizzes.0.kind'))->toBe('ASSIGNMENT');

    $attempt = $this->openPaper($this->learner)->json('attempt');
    v5Upload($attempt, HOMEWORK, v5Png())->assertCreated();
    v5Submit($attempt, [])->assertOk();
    v5Grade($attempt['id'], [HOMEWORK['prompt'] => [1, 'Page 2 is missing']])->assertOk();
    // Marked, not passed, and one hand-in left.
    $this->openPaper($this->learner)->assertOk();
    $this->saveQuiz(['kind' => 'EXAM'])->assertStatus(422);
});
