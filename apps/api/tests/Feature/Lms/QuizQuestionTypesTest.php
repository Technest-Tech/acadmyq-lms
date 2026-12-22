<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * V1-11 step 4 — questions that are not a list of choices (a short answer, a number, matching, putting
 * in order, filling blanks), and pictures and sound on a question (docs/lms/v1).
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('lms_media');
    config(['lms.media.disk' => 'lms_media', 'filesystems.disks.lms_media.driver' => 'local']);
    $this->openQuizSite();
    $this->learner = $this->joinAs();
});

const CAPITAL = ['prompt' => 'عاصمة مصر؟', 'type' => 'TEXT', 'spec' => ['accepted' => ['القاهرة', 'Cairo']]];
const PI = ['prompt' => 'Pi?', 'type' => 'NUMBER', 'spec' => ['value' => 3.14, 'tolerance' => 0.01]];
const CAPITALS = ['prompt' => 'Match', 'type' => 'MATCH', 'spec' => ['pairs' => [
    ['left' => 'Egypt', 'right' => 'Cairo'], ['left' => 'France', 'right' => 'Paris'],
    ['left' => 'Japan', 'right' => 'Tokyo'], ['left' => 'Peru', 'right' => 'Lima'],
]]];
const PLANETS = ['prompt' => 'Nearest first', 'type' => 'ORDER', 'spec' => ['items' => ['Mercury', 'Venus', 'Earth', 'Mars']]];
const SENTENCE = ['prompt' => 'Water boils at ___ and freezes at ___.', 'type' => 'BLANKS', 'spec' => ['blanks' => [
    ['accepted' => ['100', 'hundred']], ['accepted' => ['0', 'zero']],
]]];

/** Make the quiz ask only this, and open a paper on it. */
function v4Open(array $question, array $settings = []): array
{
    test()->saveQuiz($settings + ['questions' => [$question]])->assertOk();

    return test()->openPaper(test()->learner)->assertOk()->json('attempt');
}

/** Hand the paper in with this one answer. */
function v4Answer(array $attempt, mixed $response): int
{
    return test()->asLearner(test()->learner)->postJson(test()->quizUrl('/submit'), [
        'attempt_id' => $attempt['id'],
        'answers' => [['question_id' => $attempt['questions'][0]['id'], 'response' => $response]],
    ])->assertOk()->json('score');
}

/** A file the trainer uploaded, as the confirmed upload leaves it. */
function v4Asset(array $over = [], ?string $academyId = null): string
{
    $id = (string) Str::uuid();
    $academyId ??= test()->academy;
    $key = "lms/{$academyId}/{$id}/source.png";
    Storage::disk('lms_media')->put($key, 'BYTES');
    test()->asAcademy($academyId);
    DB::table('media_assets')->insert(array_merge([
        'id' => $id, 'academy_id' => $academyId, 'kind' => 'IMAGE', 'status' => 'READY',
        'original_filename' => 'map.png', 'storage_key' => $key, 'playback_path' => $key, 'size_bytes' => 5,
    ], $over));
    test()->clearTenantContext();

    return $id;
}

it('marks a short answer by the words the trainer accepts, however they are typed', function (string $typed, int $score) {
    expect(v4Answer(v4Open(CAPITAL), $typed))->toBe($score);
})->with([
    'as written' => ['القاهرة', 100],
    'ه for ة' => ['القاهره', 100],
    'with tashkeel and tatweel' => ['القَاهِـرَة', 100],
    'spaces and a full stop' => ['  القاهرة. ', 100],
    'the other language, another case' => ['CAIRO', 100],
    'another city' => ['الإسكندرية', 0],
    'part of it' => ['القاهر', 0],
]);

it('reads one hamza, one ya and one set of digits', function (string $accepted, string $typed) {
    expect(v4Answer(v4Open(['spec' => ['accepted' => [$accepted]]] + CAPITAL), $typed))->toBe(100);
})->with([
    ['أحمد شوقي', 'احمد  شوقى'], ['مؤمن', 'مومن'], ['سنة ١٩٥٢', 'سنه 1952'], ['القرن 19', 'القرن ١٩'], ['إجابة', 'أجابه'],
]);

it('marks a number within the margin the trainer allows', function (string $typed, int $score) {
    expect(v4Answer(v4Open(PI), $typed))->toBe($score);
})->with([
    ['3.14', 100], ['3.15', 100], ['3,13', 100], ['٣٫١٤', 100], ['3.16', 0], ['-3.14', 0], ['three', 0],
]);

it('reads a thousands separator, and takes no margin when none was given', function () {
    $exact = ['spec' => ['value' => 1500]] + PI;
    expect(v4Answer(v4Open($exact, ['max_attempts' => null]), '1,500'))->toBe(100)
        ->and(v4Answer($this->openPaper($this->learner)->json('attempt'), '1500.5'))->toBe(0);
});

it('marks matching, whatever order the other side is shown in', function () {
    $attempt = v4Open(CAPITALS, ['max_attempts' => null]);
    $question = $attempt['questions'][0];
    expect(array_column($question['lefts'], 'text'))->toBe(['Egypt', 'France', 'Japan', 'Peru'])
        ->and(collect($question['rights'])->pluck('text')->sort()->values()->all())->toBe(['Cairo', 'Lima', 'Paris', 'Tokyo'])
        ->and(array_intersect(array_column($question['lefts'], 'id'), array_column($question['rights'], 'id')))->toBe([]);

    $right = ['Egypt' => 'Cairo', 'France' => 'Paris', 'Japan' => 'Tokyo', 'Peru' => 'Lima'];
    $pick = fn (array $q, array $map): array => collect($q['lefts'])->mapWithKeys(fn (array $l): array => [
        $l['id'] => collect($q['rights'])->firstWhere('text', $map[$l['text']])['id'],
    ])->all();
    expect(v4Answer($attempt, $pick($question, $right)))->toBe(100);

    $again = $this->openPaper($this->learner)->json('attempt');
    $swapped = ['Egypt' => 'Paris', 'France' => 'Cairo'] + $right;
    expect(v4Answer($again, $pick($again['questions'][0], $swapped)))->toBe(0);
});

it('marks putting in order, and never shows the right order to begin with', function () {
    $attempt = v4Open(PLANETS, ['max_attempts' => null]);
    $items = $attempt['questions'][0]['items'];
    $right = ['Mercury', 'Venus', 'Earth', 'Mars'];
    expect(array_column($items, 'text'))->not->toBe($right)->toHaveCount(4);

    $ids = array_map(fn (string $t): string => collect($items)->firstWhere('text', $t)['id'], $right);
    expect(v4Answer($attempt, $ids))->toBe(100);

    // As it was shown, and a list with something missing.
    $again = $this->openPaper($this->learner)->json('attempt');
    expect(v4Answer($again, array_column($again['questions'][0]['items'], 'id')))->toBe(0);
    $third = $this->openPaper($this->learner)->json('attempt');
    expect(v4Answer($third, array_slice(array_column($third['questions'][0]['items'], 'id'), 0, 2)))->toBe(0);
});

it('marks each blank in a sentence', function () {
    $attempt = v4Open(SENTENCE, ['max_attempts' => null]);
    $blanks = array_column($attempt['questions'][0]['blanks'], 'id');
    expect($blanks)->toHaveCount(2)
        ->and(v4Answer($attempt, [$blanks[0] => '١٠٠', $blanks[1] => '0']))->toBe(100);

    $again = $this->openPaper($this->learner)->json('attempt');
    $blanks = array_column($again['questions'][0]['blanks'], 'id');
    expect(v4Answer($again, [$blanks[0] => '0', $blanks[1] => '100']))->toBe(0);
});

it('gives part of the points for the parts that are right, where the trainer allows it', function (array $question, callable $answer, int $score) {
    $attempt = v4Open($question, ['partial_credit' => true]);
    expect(v4Answer($attempt, $answer($attempt['questions'][0])))->toBe($score);
})->with([
    'three of four pairs' => [CAPITALS, fn (array $q): array => collect($q['lefts'])->mapWithKeys(fn (array $l): array => [
        $l['id'] => collect($q['rights'])->firstWhere('text', ['Egypt' => 'Cairo', 'France' => 'Paris', 'Japan' => 'Tokyo', 'Peru' => 'Tokyo'][$l['text']])['id'],
    ])->all(), 75],
    'two of four in place' => [PLANETS, fn (array $q): array => array_map(
        fn (string $t): string => collect($q['items'])->firstWhere('text', $t)['id'], ['Venus', 'Mercury', 'Earth', 'Mars'],
    ), 50],
    'one of two blanks' => [SENTENCE, fn (array $q): array => [$q['blanks'][0]['id'] => '100'], 50],
    'a short answer is right or wrong' => [CAPITAL, fn (): string => 'القاهر', 0],
]);

it('sends the learner no right answer of any type before the paper is in', function () {
    $this->saveQuiz(['questions' => [CAPITAL, PI, CAPITALS, PLANETS, SENTENCE]])->assertOk();
    $body = $this->openPaper($this->learner)->assertOk();
    foreach ([$body, $this->quizState($this->learner)] as $response) {
        expect($response->getContent())->not->toMatch('/accepted|القاهرة|\\\\u0627\\\\u0644\\\\u0642|tolerance|3\.14|"pairs"|"order"|hundred|spec|right_id/');
    }
});

it('keeps an answer of every type while the paper is open, and gives it back', function () {
    $this->saveQuiz(['questions' => [CAPITAL, CAPITALS, PLANETS, SENTENCE]])->assertOk();
    $attempt = $this->openPaper($this->learner)->json('attempt');
    [$text, $match, $order, $blanks] = $attempt['questions'];
    $answers = [
        $text['id'] => 'Alexandria',
        $match['id'] => [$match['lefts'][0]['id'] => $match['rights'][1]['id']],
        $order['id'] => array_reverse(array_column($order['items'], 'id')),
        $blanks['id'] => [$blanks['blanks'][1]['id'] => 'zero'],
    ];
    $this->asLearner($this->learner)->putJson($this->quizUrl('/answers'), [
        'attempt_id' => $attempt['id'],
        'answers' => collect($answers)->map(fn ($response, $id): array => ['question_id' => $id, 'response' => $response])->values()->all(),
    ])->assertOk();

    $kept = $this->quizState($this->learner)->json('attempt.answers');
    foreach ($answers as $id => $response) {
        expect($kept[$id]['response'])->toBe($response);
    }

    // Emptied again.
    $this->asLearner($this->learner)->putJson($this->quizUrl('/answers'), [
        'attempt_id' => $attempt['id'], 'answers' => [['question_id' => $text['id'], 'response' => '']],
    ])->assertOk();
    expect($this->quizState($this->learner)->json("attempt.answers.{$text['id']}.response"))->toBeNull();
});

it('drops an answer that is not of the question\'s kind instead of failing', function (mixed $response) {
    $attempt = v4Open(CAPITALS);
    expect(v4Answer($attempt, $response))->toBe(0);
})->with([
    'words' => ['Cairo'],
    'ids of nothing' => [[(string) Str::uuid() => (string) Str::uuid()]],
    'lists in a list' => [[[['x']]]],
]);

it('reads the paper back part by part, with what was right', function () {
    $this->saveQuiz(['show_answers' => 'AFTER_ATTEMPT', 'questions' => [CAPITAL, PI, CAPITALS, PLANETS, SENTENCE]])->assertOk();
    $attempt = $this->openPaper($this->learner)->json('attempt');
    [$text, , $match, $order, $blanks] = $attempt['questions'];
    $this->asLearner($this->learner)->postJson($this->quizUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => [
        ['question_id' => $text['id'], 'response' => 'Giza'],
        ['question_id' => $match['id'], 'response' => [$match['lefts'][0]['id'] => collect($match['rights'])->firstWhere('text', 'Cairo')['id']]],
        ['question_id' => $order['id'], 'response' => array_map(
            fn (string $t): string => collect($order['items'])->firstWhere('text', $t)['id'], ['Venus', 'Mercury', 'Earth', 'Mars'])],
        ['question_id' => $blanks['id'], 'response' => [$blanks['blanks'][0]['id'] => '90']],
    ]])->assertOk();

    $read = $this->readPaper($this->learner, $attempt['id'])->assertOk()->json('attempt.questions');
    expect($read[0]['parts'])->toBe([['label' => null, 'given' => 'Giza', 'right' => ['القاهرة', 'Cairo'], 'correct' => false]])
        ->and($read[1]['parts'])->toBe([['label' => null, 'given' => null, 'right' => ['3.14'], 'correct' => false]])
        ->and($read[1]['tolerance'])->toBe(0.01)
        ->and($read[2]['parts'][0])->toBe(['label' => 'Egypt', 'given' => 'Cairo', 'right' => ['Cairo'], 'correct' => true])
        ->and($read[2]['parts'][1])->toBe(['label' => 'France', 'given' => null, 'right' => ['Paris'], 'correct' => false])
        ->and($read[3]['parts'][0])->toBe(['label' => null, 'given' => 'Venus', 'right' => ['Mercury'], 'correct' => false])
        ->and($read[3]['parts'][2]['correct'])->toBeTrue()
        ->and($read[4]['parts'][0]['given'])->toBe('90')
        ->and(collect($read)->pluck('is_correct')->all())->toBe([false, false, false, false, false]);

    // The trainer reads the same one, and the question list counts them.
    $this->asTrainer()->getJson("/api/courses/quizzes/attempts/{$attempt['id']}")->assertOk()
        ->assertJsonPath('attempt.questions.0.parts.0.given', 'Giza');
    $this->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk()
        ->assertJsonPath('questions.0.type', 'TEXT')->assertJsonPath('questions.0.correct_rate', 0);
});

it('refuses a question that could not be marked, and saves nothing of it', function (array $question, string $field) {
    $before = $this->readQuiz()['questions'];
    $this->saveQuiz(['questions' => [$question]])->assertStatus(422)->assertJsonValidationErrors("questions.0.{$field}");
    expect($this->readQuiz()['questions'])->toBe($before);
})->with([
    'no accepted answer' => [['spec' => ['accepted' => ['', ' ']]] + CAPITAL, 'spec.accepted'],
    'nothing at all about it' => [['prompt' => 'X', 'type' => 'TEXT'], 'spec.accepted'],
    'a number without its value' => [['spec' => ['tolerance' => 1]] + PI, 'spec.value'],
    'a margin below zero' => [['spec' => ['value' => 1, 'tolerance' => -1]] + PI, 'spec.tolerance'],
    'one pair' => [['spec' => ['pairs' => [['left' => 'a', 'right' => 'b']]]] + CAPITALS, 'spec.pairs'],
    'half a pair' => [['spec' => ['pairs' => [['left' => 'a', 'right' => 'b'], ['left' => 'c', 'right' => '']]]] + CAPITALS, 'spec.pairs'],
    'pairs that all end the same' => [['spec' => ['pairs' => [['left' => 'a', 'right' => 'b'], ['left' => 'c', 'right' => 'b']]]] + CAPITALS, 'spec.pairs'],
    'one thing to order' => [['spec' => ['items' => ['a']]] + PLANETS, 'spec.items'],
    'the same thing twice to order' => [['spec' => ['items' => ['a', 'a']]] + PLANETS, 'spec.items'],
    'a blank with no answer' => [['spec' => ['blanks' => [['accepted' => ['100']]]]] + SENTENCE, 'spec.blanks'],
    'a sentence without a blank' => [['prompt' => 'Water boils.'] + SENTENCE, 'spec.blanks'],
    'one choice' => [['prompt' => 'X', 'type' => 'SINGLE', 'options' => [['text' => 'a', 'is_correct' => true]]], 'options'],
    'a choice with neither words nor a picture' => [['prompt' => 'X', 'type' => 'SINGLE', 'options' => [['text' => 'a', 'is_correct' => true], ['text' => '']]], 'options'],
    'a type nobody knows' => [['type' => 'ESSAYISH'] + CAPITAL, 'type'],
]);

it('gives the trainer the question back as it was written', function () {
    $this->saveQuiz(['questions' => [CAPITAL, PI, CAPITALS, PLANETS, SENTENCE]])->assertOk();
    $saved = $this->readQuiz()['questions'];
    expect($saved[0]['spec'])->toBe(CAPITAL['spec'])
        ->and($saved[1]['spec'])->toEqual(PI['spec'])
        ->and($saved[2]['spec'])->toBe(CAPITALS['spec'])
        ->and($saved[3]['spec'])->toBe(PLANETS['spec'])
        ->and($saved[4]['spec'])->toBe(SENTENCE['spec'])
        ->and($saved[0]['options'])->toBe([]);

    // Changed into choices: what it accepted goes, the question stays the same one.
    $this->saveQuiz(['questions' => [['id' => $saved[0]['id'], 'prompt' => 'Capital?', 'type' => 'SINGLE', 'options' => [
        ['text' => 'Cairo', 'is_correct' => true], ['text' => 'Giza'],
    ]]]])->assertOk();
    $now = $this->readQuiz()['questions'];
    expect($now[0]['id'])->toBe($saved[0]['id'])->and($now[0]['spec'])->toBeNull()->and($now[0]['options'])->toHaveCount(2);
});

it('shows a picture or plays a sound with a question, and a picture as a choice', function () {
    $picture = v4Asset();
    $sound = v4Asset(['kind' => 'AUDIO', 'original_filename' => 'word.mp3']);
    $choice = v4Asset();
    $this->saveQuiz(['questions' => [
        ['media_asset_id' => $picture] + CAPITAL,
        ['prompt' => 'Which flag?', 'type' => 'SINGLE', 'media_asset_id' => $sound, 'options' => [
            ['text' => '', 'media_asset_id' => $choice, 'is_correct' => true], ['text' => 'None of these'],
        ]],
    ]])->assertOk();

    $built = $this->readQuiz()['questions'];
    expect($built[0]['media'])->toMatchArray(['id' => $picture, 'kind' => 'IMAGE'])
        ->and($built[1]['media'])->toMatchArray(['id' => $sound, 'kind' => 'AUDIO'])
        ->and($built[1]['options'][0]['media'])->toMatchArray(['id' => $choice, 'kind' => 'IMAGE']);

    $shown = $this->openPaper($this->learner)->assertOk()->json('attempt.questions');
    expect($shown[0]['media']['kind'])->toBe('IMAGE')
        ->and($this->get($shown[0]['media']['url'])->assertOk()->baseResponse->getFile()->getContent())->toBe('BYTES')
        ->and($shown[1]['media']['kind'])->toBe('AUDIO')
        ->and($shown[1]['options'][0]['media']['url'])->toContain('signature')
        ->and($shown[1]['options'][1]['media'])->toBeNull();

    // A page that knows nothing of files saves the quiz: they stay where they were.
    $plain = array_map(fn (array $q): array => ['id' => $q['id'], 'prompt' => $q['prompt'], 'type' => $q['type'], 'spec' => $q['spec'],
        'options' => array_map(fn (array $o): array => ['id' => $o['id'], 'text' => $o['text'] ?: 'Egypt', 'is_correct' => $o['is_correct']], $q['options'])], $built);
    $this->saveQuiz(['questions' => $plain])->assertOk();
    expect($this->readQuiz()['questions'][0]['media']['id'])->toBe($picture)
        ->and($this->readQuiz()['questions'][1]['options'][0]['media']['id'])->toBe($choice);

    // Taken off.
    $plain[0]['media_asset_id'] = null;
    $this->saveQuiz(['questions' => $plain])->assertOk();
    expect($this->readQuiz()['questions'][0]['media'])->toBeNull();
});

it('refuses a file that is not this academy\'s, not there yet, or not of a kind that can be shown', function () {
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'elsewhere']);
    $files = [
        'theirs' => v4Asset(academyId: $other),
        'on its way' => v4Asset(['status' => 'PENDING']),
        'a video' => v4Asset(['kind' => 'VIDEO']),
        'nothing' => (string) Str::uuid(),
    ];
    foreach ($files as $what => $id) {
        $this->saveQuiz(['questions' => [['media_asset_id' => $id] + CAPITAL]])
            ->assertStatus(422)->assertJsonValidationErrors('questions.0.media_asset_id');
    }
    $sound = v4Asset(['kind' => 'AUDIO']);
    $this->saveQuiz(['questions' => [['prompt' => 'X', 'type' => 'SINGLE', 'options' => [
        ['text' => 'a', 'is_correct' => true, 'media_asset_id' => $sound], ['text' => 'b'],
    ]]]])->assertStatus(422)->assertJsonValidationErrors('questions.0.options.0.media_asset_id');
});

it('keeps every file a quiz or an old paper shows, when the storage is swept', function () {
    $day = fn (int $days): string => now()->subDays($days)->toIso8601String();
    $old = ['created_at' => $day(60), 'updated_at' => $day(60)];
    [$first, $choice, $live, $unused] = [v4Asset($old), v4Asset($old), v4Asset($old), v4Asset($old)];
    $ask = fn (string $media): array => [['prompt' => 'Which flag?', 'type' => 'SINGLE', 'media_asset_id' => $media, 'options' => [
        ['text' => 'a', 'is_correct' => true, 'media_asset_id' => $media === $first ? $choice : null], ['text' => 'b'],
    ]]];
    $this->saveQuiz(['show_answers' => 'AFTER_ATTEMPT', 'questions' => $ask($first)])->assertOk();
    $attempt = $this->openPaper($this->learner)->json('attempt');
    $this->asLearner($this->learner)->postJson($this->quizUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => []])->assertOk();

    // A new list of questions, with another picture: the first two are now only on that learner's paper.
    $this->saveQuiz(['questions' => $ask($live)])->assertOk();
    foreach ([$first, $choice, $live, $unused] as $id) {
        touch(Storage::disk('lms_media')->path("lms/{$this->academy}/{$id}/source.png"), now()->subDays(60)->getTimestamp());
    }

    $this->clearTenantContext();
    expect(Artisan::call('lms:storage-sweep', ['--force' => true, '--unused' => true]))->toBe(0);

    $left = fn (string $id): bool => Storage::disk('lms_media')->exists("lms/{$this->academy}/{$id}/source.png");
    expect([$left($first), $left($choice), $left($live), $left($unused)])->toBe([true, true, true, false]);
    $this->readPaper($this->learner, $attempt['id'])->assertOk()->assertJsonPath('attempt.questions.0.media.kind', 'IMAGE');

    // The trainer deletes the attempt: nothing shows them any more.
    $this->asTrainer()->deleteJson("/api/courses/quizzes/attempts/{$attempt['id']}")->assertOk();
    $this->clearTenantContext();
    Artisan::call('lms:storage-sweep', ['--force' => true, '--unused' => true]);
    // The question that was replaced is kept for the record, and its files with it.
    expect([$left($first), $left($live)])->toBe([true, true]);
});
