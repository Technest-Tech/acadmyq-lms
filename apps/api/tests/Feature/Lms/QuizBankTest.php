<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * V1-11 step 6 — a question bank for the site, questions a quiz takes from it at random, questions
 * read from a file, and a quiz copied to another course (docs/lms/v1).
 *
 * What these cases defend: a question taken from the bank is a copy, so a quiz that is in use never
 * changes under its learners; a paper keeps what it drew; a quiz made only of drawn questions is a
 * quiz; and a file is read as a trainer really writes one.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('lms_media');
    config(['lms.media.disk' => 'lms_media', 'filesystems.disks.lms_media.driver' => 'local']);
    $this->openQuizSite();
});

const BANK = '/api/courses/quizzes/bank';

/** A bank question answered by picking: "yes" is the right answer. */
function bankChoice(string $prompt, ?string $category = null, ?string $difficulty = null, int $points = 1): array
{
    return [
        'prompt' => $prompt, 'type' => 'SINGLE', 'points' => $points, 'category' => $category, 'difficulty' => $difficulty,
        'options' => [['text' => 'yes', 'is_correct' => true], ['text' => 'no']],
    ];
}

/** @param list<array<string,mixed>> $questions @return list<string> their ids */
function bankAdd(array $questions): array
{
    return test()->asTrainer()->postJson(BANK, ['questions' => $questions])->assertCreated()->json('ids');
}

/** @return array<string,mixed> the bank as its page reads it */
function bankRead(array $query = []): array
{
    return test()->asTrainer()->getJson(BANK.'?'.http_build_query($query))->assertOk()->json();
}

function bankCategoryId(string $name): string
{
    return collect(bankRead()['categories'])->firstWhere('name', $name)['id'];
}

/** A file as a trainer saves it from Excel: text, numbers, TRUE and FALSE cells, and lines inside a cell. */
function bankWorkbook(array $rows): UploadedFile
{
    $body = '';
    foreach ($rows as $r => $cells) {
        $body .= '<row r="'.($r + 1).'">';
        foreach ($cells as $c => $value) {
            $at = chr(65 + $c).($r + 1);
            $body .= match (true) {
                $value === null => '',
                is_bool($value) => "<c r=\"{$at}\" t=\"b\"><v>".(int) $value.'</v></c>',
                is_string($value) => "<c r=\"{$at}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">".htmlspecialchars($value, ENT_XML1).'</t></is></c>',
                default => "<c r=\"{$at}\"><v>{$value}</v></c>",
            };
        }
        $body .= '</row>';
    }
    $ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    $path = tempnam(sys_get_temp_dir(), 'bank').'.xlsx';
    $zip = new ZipArchive;
    $zip->open($path, ZipArchive::CREATE);
    $zip->addFromString('xl/worksheets/sheet1.xml', "<?xml version=\"1.0\"?><worksheet {$ns}><sheetData>{$body}</sheetData></worksheet>");
    $zip->close();

    return new UploadedFile($path, 'questions.xlsx', null, null, true);
}

function bankPreview(UploadedFile $file): TestResponse
{
    return test()->asTrainer()->post('/api/courses/quizzes/import/preview', ['file' => $file], ['Accept' => 'application/json']);
}

// ── the bank ─────────────────────────────────────────────────────────────────

it('keeps questions that belong to no quiz, found by their words, their category and how hard they are', function () {
    bankAdd([
        bankChoice('Is water wet?', 'Science', 'EASY'),
        bankChoice('Is fire cold?', ' science ', 'HARD', points: 3),
        bankChoice('Is Cairo in Egypt?', 'Geography'),
        ['prompt' => 'عاصمة مصر؟', 'type' => 'TEXT', 'spec' => ['accepted' => ['القاهرة']]],
    ]);

    $bank = bankRead();
    expect($bank['total'])->toBe(4)
        // One name once, however it was typed the second time.
        ->and(collect($bank['categories'])->pluck('count', 'name')->all())->toBe(['Geography' => 1, 'Science' => 2])
        ->and($bank['questions'][0])->toHaveKeys(['id', 'prompt', 'type', 'points', 'options', 'spec', 'category', 'category_id', 'difficulty']);
    $fire = collect($bank['questions'])->firstWhere('prompt', 'Is fire cold?');
    expect($fire['category'])->toBe('Science')->and($fire['difficulty'])->toBe('HARD')->and($fire['points'])->toBe(3)
        ->and(array_column($fire['options'], 'is_correct'))->toBe([true, false]);

    expect(array_column(bankRead(['search' => 'WATER'])['questions'], 'prompt'))->toBe(['Is water wet?'])
        ->and(bankRead(['category' => bankCategoryId('Science')])['total'])->toBe(2)
        ->and(array_column(bankRead(['category' => 'none'])['questions'], 'prompt'))->toBe(['عاصمة مصر؟'])
        ->and(array_column(bankRead(['difficulty' => 'HARD'])['questions'], 'prompt'))->toBe(['Is fire cold?'])
        ->and(bankRead(['type' => 'TEXT'])['total'])->toBe(1);

    // The quiz of the course is not in the bank, and the bank is not in the quiz.
    expect(array_column($this->readQuiz()['questions'], 'prompt'))->toBe(['2+2?', 'Pick the primes']);
});

it('refuses a bank question that could not be marked', function () {
    $this->asTrainer()->postJson(BANK, ['questions' => [
        ['prompt' => 'Which?', 'type' => 'SINGLE', 'options' => [['text' => 'a'], ['text' => 'b']]],
    ]])->assertUnprocessable()->assertJsonValidationErrors('questions.0.options');
    $this->postJson(BANK, ['questions' => [bankChoice('Hard?', difficulty: 'IMPOSSIBLE')]])
        ->assertUnprocessable()->assertJsonValidationErrors('questions.0.difficulty');
    expect(bankRead()['total'])->toBe(0);
});

it('changes a bank question in its place, and puts one away without losing it', function () {
    [$id, $other] = bankAdd([bankChoice('Is water wet?', 'Science', 'EASY'), bankChoice('Is fire cold?', 'Science')]);
    $question = collect(bankRead()['questions'])->firstWhere('id', $id);

    $this->asTrainer()->putJson(BANK."/{$id}", [
        'prompt' => 'Is water dry?', 'type' => 'SINGLE', 'points' => 2, 'category' => 'Chemistry', 'difficulty' => null,
        'options' => [
            ['id' => collect($question['options'])->firstWhere('text', 'yes')['id'], 'text' => 'yes'],
            ['id' => collect($question['options'])->firstWhere('text', 'no')['id'], 'text' => 'no', 'is_correct' => true],
        ],
    ])->assertOk();

    $bank = bankRead(['search' => 'dry']);
    expect($bank['questions'][0]['id'])->toBe($id)
        ->and($bank['questions'][0]['category'])->toBe('Chemistry')
        ->and($bank['questions'][0]['difficulty'])->toBeNull()
        ->and(array_column($bank['questions'][0]['options'], 'is_correct'))->toBe([false, true]);

    $this->deleteJson(BANK."/{$other}")->assertOk();
    $bank = bankRead();
    // A category with nothing in it is gone.
    expect($bank['total'])->toBe(1)->and(array_column($bank['categories'], 'name'))->toBe(['Chemistry']);
    $this->asAcademy($this->academy);
    expect(DB::table('quiz_questions')->where('id', $other)->value('archived_at'))->not->toBeNull();
    $this->clearTenantContext();

    // Not a quiz's question, and not another site's.
    $ofQuiz = $this->readQuiz()['questions'][0]['id'];
    $this->asTrainer()->deleteJson(BANK."/{$ofQuiz}")->assertNotFound();
    $elsewhere = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS']);
    $stranger = $this->makeUser($elsewhere, 'ACADEMY_OWNER');
    $this->asTrainer($stranger)->deleteJson(BANK."/{$id}")->assertNotFound();
    expect($this->asTrainer($stranger)->getJson(BANK)->assertOk()->json('total'))->toBe(0);
});

it('renames a category, and joins two when the new name is taken', function () {
    bankAdd([bankChoice('One', 'Maths'), bankChoice('Two', 'Math'), bankChoice('Three', 'Math')]);

    $this->asTrainer()->putJson(BANK.'/categories/'.bankCategoryId('Maths'), ['name' => 'Algebra'])->assertOk();
    expect(collect(bankRead()['categories'])->pluck('count', 'name')->all())->toBe(['Algebra' => 1, 'Math' => 2]);

    $kept = bankCategoryId('Math');
    $this->putJson(BANK.'/categories/'.bankCategoryId('Algebra'), ['name' => 'math'])->assertOk()->assertJsonPath('id', $kept);
    expect(collect(bankRead()['categories'])->pluck('count', 'name')->all())->toBe(['Math' => 3]);
});

it('keeps the bank from whoever may not read the courses', function () {
    [$id] = bankAdd([bankChoice('Is water wet?')]);
    $teacher = $this->makeUser($this->academy, 'TEACHER');
    $this->asTrainer($teacher)->getJson(BANK)->assertForbidden();
    $this->postJson(BANK, ['questions' => [bankChoice('Mine')]])->assertForbidden();
    $this->deleteJson(BANK."/{$id}")->assertForbidden();
});

it('never lets the storage sweep take a picture a bank question shows', function () {
    $asset = (string) Str::uuid();
    $key = "lms/{$this->academy}/{$asset}/source.png";
    Storage::disk('lms_media')->put($key, 'BYTES');
    $this->asAcademy($this->academy);
    DB::table('media_assets')->insert([
        'id' => $asset, 'academy_id' => $this->academy, 'kind' => 'IMAGE', 'status' => 'READY',
        'original_filename' => 'map.png', 'storage_key' => $key, 'playback_path' => $key, 'size_bytes' => 5,
        'created_at' => now()->subDays(30),
    ]);
    $this->clearTenantContext();
    bankAdd([bankChoice('What is on the map?') + ['media_asset_id' => $asset]]);
    expect(bankRead()['questions'][0]['media']['kind'])->toBe('IMAGE');

    expect(Artisan::call('lms:storage-sweep', ['--force' => true, '--unused' => true]))->toBe(0);
    Storage::disk('lms_media')->assertExists($key);
});

// ── from the bank into a quiz ────────────────────────────────────────────────

it('copies a bank question into a quiz, so changing the bank leaves the quiz as it was', function () {
    [$id] = bankAdd([bankChoice('Is water wet?', 'Science')]);
    $picked = bankRead()['questions'][0];

    // What the editor does: the question goes into the draft without its id, and is saved as new.
    $this->saveQuiz(['questions' => [[
        'prompt' => $picked['prompt'], 'type' => $picked['type'], 'points' => $picked['points'],
        'options' => array_map(fn (array $o): array => ['text' => $o['text'], 'is_correct' => $o['is_correct']], $picked['options']),
    ]]])->assertOk();
    $this->asTrainer()->putJson(BANK."/{$id}", ['prompt' => 'Changed in the bank'] + bankChoice('x'))->assertOk();

    $quiz = $this->readQuiz();
    expect($quiz['questions'][0]['prompt'])->toBe('Is water wet?')->and($quiz['questions'][0]['id'])->not->toBe($id);
});

it('copies the questions of a quiz into the bank once', function () {
    $this->asTrainer()->postJson("/api/courses/quizzes/{$this->quizId}/to-bank", ['category' => 'Physics'])
        ->assertOk()->assertJson(['added' => 2, 'skipped' => 0]);
    $bank = bankRead();
    expect(array_column($bank['questions'], 'prompt'))->toEqualCanonicalizing(['2+2?', 'Pick the primes'])
        ->and(array_values(array_unique(array_column($bank['questions'], 'category'))))->toBe(['Physics'])
        ->and(array_column(collect($bank['questions'])->firstWhere('prompt', 'Pick the primes')['options'], 'is_correct'))->toBe([true, true, false]);

    // Again: what is there already is not added twice.
    $this->postJson("/api/courses/quizzes/{$this->quizId}/to-bank")->assertOk()->assertJson(['added' => 0, 'skipped' => 2]);
    expect(bankRead()['total'])->toBe(2)
        // The quiz still has its own.
        ->and($this->readQuiz()['questions'])->toHaveCount(2);
});

// ── questions drawn at random ────────────────────────────────────────────────

it('draws questions from a category onto each paper, without one twice, and keeps the paper as it was drawn', function () {
    bankAdd(array_map(fn (int $n): array => bankChoice("Science {$n}", 'Science'), range(1, 6)));
    bankAdd([bankChoice('History 1', 'History'), bankChoice('Loose 1')]);
    $this->saveQuiz(['draws' => [['category_id' => bankCategoryId('Science'), 'take' => 4]]])->assertOk();

    $quiz = $this->readQuiz();
    expect($quiz['draws'])->toHaveCount(1)
        ->and($quiz['draws'][0])->toMatchArray(['category' => 'Science', 'difficulty' => null, 'take' => 4, 'available' => 6]);

    $learner = $this->joinAs();
    // The learner is told how many they will be asked, before a paper exists.
    expect($this->quizState($learner)->assertOk()->json('quiz.question_count'))->toBe(6);

    $attempt = $this->openPaper($learner)->assertOk()->json('attempt');
    $prompts = array_column($attempt['questions'], 'prompt');
    $drawn = array_values(array_filter($prompts, fn (string $p): bool => str_starts_with($p, 'Science')));
    expect($prompts)->toHaveCount(6)
        ->and(array_slice($prompts, 0, 2))->toBe(['2+2?', 'Pick the primes'])
        ->and($drawn)->toHaveCount(4)->and(array_unique($drawn))->toHaveCount(4);

    // The bank changes while the paper is open: the paper does not.
    $this->asAcademy($this->academy);
    $ids = DB::table('quiz_questions')->whereNull('quiz_id')->pluck('id')->all();
    $this->clearTenantContext();
    foreach ($ids as $id) {
        $this->asTrainer()->deleteJson(BANK."/{$id}")->assertOk();
    }
    expect(array_column($this->openPaper($learner)->assertOk()->json('attempt.questions'), 'prompt'))->toBe($prompts);

    // Every drawn question is answered "yes", which is right: 4 of the 6 points.
    $answers = array_map(fn (array $q): array => [
        'question_id' => $q['id'],
        'selected_option_ids' => collect($q['options'])->where('text', 'yes')->pluck('id')->values()->all(),
    ], $attempt['questions']);
    $this->asLearner($learner)->postJson($this->quizUrl('/submit'), ['attempt_id' => $attempt['id'], 'answers' => $answers])
        ->assertOk()->assertJsonPath('score', 67)->assertJsonPath('passed', true);
});

it('never draws a question the quiz already asks in its own words', function () {
    // The quiz's own two went to the bank, beside one the quiz does not have.
    $this->asTrainer()->postJson("/api/courses/quizzes/{$this->quizId}/to-bank", ['category' => 'Sums'])->assertOk();
    bankAdd([bankChoice('Three times three?', 'Sums')]);
    $this->saveQuiz(['draws' => [['category_id' => bankCategoryId('Sums'), 'take' => 3]]])->assertOk();

    // Three are in the category; one is left for this quiz, and that is what it says everywhere.
    expect($this->readQuiz()['draws'][0])->toMatchArray(['take' => 3, 'available' => 1]);
    $row = collect($this->asTrainer()->getJson('/api/courses/quizzes')->assertOk()->json('quizzes'))->firstWhere('id', $this->quizId);
    expect($row)->toMatchArray(['question_count' => 3, 'drawn_count' => 1]);

    $learner = $this->joinAs();
    expect($this->quizState($learner)->assertOk()->json('quiz.question_count'))->toBe(3);
    $prompts = array_column($this->openPaper($learner)->assertOk()->json('attempt.questions'), 'prompt');
    expect($prompts)->toBe(['2+2?', 'Pick the primes', 'Three times three?']);
});

it('takes what there is when the bank has fewer than asked, and the hard ones first when two rules share a category', function () {
    bankAdd([
        bankChoice('Hard 1', 'Science', 'HARD'), bankChoice('Hard 2', 'Science', 'HARD'),
        bankChoice('Easy 1', 'Science', 'EASY'), bankChoice('Plain 1', 'Science'),
    ]);
    $science = bankCategoryId('Science');
    $this->saveQuiz(['questions' => [], 'draws' => [
        ['category_id' => $science, 'take' => 10],
        ['category_id' => $science, 'difficulty' => 'HARD', 'take' => 1],
    ]])->assertOk();

    $quiz = $this->readQuiz();
    expect(array_column($quiz['draws'], 'available'))->toBe([4, 2]);
    // One hard one, then the three that are left: never five.
    $attempt = $this->openPaper($this->joinAs())->assertOk()->json('attempt');
    expect($attempt['questions'])->toHaveCount(4)
        ->and(array_unique(array_column($attempt['questions'], 'id')))->toHaveCount(4);
    $listed = collect($this->asTrainer()->getJson('/api/courses/quizzes')->json('quizzes'))->firstWhere('id', $this->quizId);
    expect($listed['question_count'])->toBe(4)->and($listed['drawn_count'])->toBe(4);

    // The same rule twice says nothing new.
    $this->saveQuiz(['draws' => [['category_id' => $science, 'take' => 1], ['category_id' => $science, 'take' => 2]]])
        ->assertUnprocessable()->assertJsonValidationErrors('draws.1.category_id');
    // A category of another site is not one of ours.
    $this->saveQuiz(['draws' => [['category_id' => (string) Str::uuid(), 'take' => 1]]])
        ->assertUnprocessable()->assertJsonValidationErrors('draws.0.category_id');
});

it('counts a quiz made only of drawn questions as a quiz, and one whose category is empty as none', function () {
    $learner = $this->joinAs();
    $this->saveQuiz(['questions' => [], 'draws' => [['category_id' => null, 'take' => 2]]])->assertOk();
    // Nothing in the bank yet: nothing to answer.
    expect($this->quizState($learner)->json('quiz.question_count'))->toBe(0);
    $this->openPaper($learner)->assertUnprocessable()->assertJsonPath('code', 'quiz_empty');

    bankAdd([bankChoice('Loose 1'), bankChoice('Loose 2'), bankChoice('Loose 3'), bankChoice('Filed', 'Science')]);
    expect($this->quizState($learner)->json('quiz.question_count'))->toBe(2);
    $attempt = $this->openPaper($learner)->assertOk()->json('attempt');
    // "No category" is the questions without one, not the whole bank.
    expect(array_column($attempt['questions'], 'prompt'))->each->toStartWith('Loose');

    // The course cannot be finished around it now.
    $this->asLearner($learner)->postJson("/api/learn/lessons/{$this->lessonId}/progress", ['completed' => true]);
    expect($this->asLearner($learner)->getJson("/api/learn/courses/{$this->slug}/certificate")->json('certificate'))->toBeNull();
});

it('shows how the drawn questions were answered beside the quiz\'s own', function () {
    bankAdd([bankChoice('Science 1', 'Science'), bankChoice('Science 2', 'Science')]);
    $this->saveQuiz(['draws' => [['category_id' => bankCategoryId('Science'), 'take' => 1]]])->assertOk();
    $this->sit($this->joinAs(), self::RIGHT)->assertOk();

    $stats = $this->asTrainer()->getJson("/api/courses/quizzes/{$this->quizId}/results")->assertOk()->json('questions');
    expect($stats)->toHaveCount(3)
        ->and(array_column($stats, 'drawn'))->toBe([false, false, true])
        ->and($stats[2]['prompt'])->toStartWith('Science')
        ->and($stats[2]['asked'])->toBe(1);
});

// ── from a file ──────────────────────────────────────────────────────────────

it('reads questions from a workbook as a trainer writes one, and says what each row is', function () {
    bankAdd([bankChoice('Already there?')]);
    $rows = bankPreview(bankWorkbook([
        ['السؤال', 'النوع', 'الإجابات', 'الإجابة الصحيحة', 'النقاط', 'الشرح', 'التصنيف', 'الصعوبة'],
        ['ما عاصمة مصر؟', null, "القاهرة\nالإسكندرية\nأسوان", 'القاهرة', 2, 'هي أكبر مدنها', 'جغرافيا', 'سهل'],
        ['اختر الأعداد الأولية', null, '2 | 3 | 4', '2 | 3', null, null, 'حساب', 'متوسط'],
        ['الأرض كروية', null, null, true, null, null, null, null],
        ['كم يساوي 2+2؟', null, null, 4, null, null, 'حساب', 'صعب'],
        ['اكتب عاصمة فرنسا', null, null, 'باريس | Paris', null, null, null, null],
        ['يغلي الماء عند ___ ويتجمد عند ___', null, null, '100 / مئة | 0', null, null, null, null],
        ['رتب الكواكب', 'ترتيب', "عطارد\nالزهرة\nالأرض", null, null, null, null, null],
        ['وصّل الدولة بعاصمتها', 'توصيل', "مصر = القاهرة\nفرنسا = باريس", null, null, null, null, null],
        ['اكتب فقرة عن الماء', null, null, null, 5, null, null, null],
        ['ارفع صورة الواجب', 'ملف', null, null, null, null, null, null],
        [null, null, null, null, null, null, null, null],
        ['ما عاصمة مصر؟', null, 'القاهرة | طنطا', 'القاهرة', null, null, null, null],
        ['Already there?', null, 'yes | no', 'yes', null, null, null, null],
        ['بلا إجابة صحيحة', null, 'أ | ب', null, null, null, null, null],
        ['إجابة ليست من الاختيارات', null, 'أحمر | أزرق', 'أخضر', null, null, null, null],
        ['نوع غريب', 'لغز', null, 'س', null, null, null, null],
        [null, null, 'أ | ب', 'أ', null, null, null, null],
        ['نقاط كثيرة', null, null, 'نعم', 500, null, null, null],
    ]))->assertOk();

    expect($rows->json('counts'))->toBe(['good' => 10, 'existing' => 1, 'duplicate' => 1, 'error' => 5]);
    $by = collect($rows->json('rows'))->keyBy('line');

    $capital = $by[2]['question'];
    expect($by[2]['state'])->toBe('good')
        ->and($capital)->toMatchArray(['prompt' => 'ما عاصمة مصر؟', 'type' => 'SINGLE', 'points' => 2, 'explanation' => 'هي أكبر مدنها', 'category' => 'جغرافيا', 'difficulty' => 'EASY'])
        ->and(array_column($capital['options'], 'is_correct', 'text'))->toBe(['القاهرة' => true, 'الإسكندرية' => false, 'أسوان' => false])
        ->and($by[3]['question']['type'])->toBe('MULTIPLE')
        ->and(array_column($by[3]['question']['options'], 'is_correct'))->toBe([true, true, false])
        ->and($by[3]['question']['difficulty'])->toBe('MEDIUM')
        ->and($by[4]['question']['type'])->toBe('TRUE_FALSE')
        ->and(array_column($by[4]['question']['options'], 'is_correct'))->toBe([true, false])
        ->and($by[5]['question'])->toMatchArray(['type' => 'NUMBER', 'difficulty' => 'HARD'])
        ->and($by[5]['question']['spec']['value'])->toEqual(4)
        ->and($by[6]['question']['spec']['accepted'])->toBe(['باريس', 'Paris'])
        ->and($by[7]['question']['type'])->toBe('BLANKS')
        ->and($by[7]['question']['spec']['blanks'])->toBe([['accepted' => ['100', 'مئة']], ['accepted' => ['0']]])
        ->and($by[8]['question']['spec']['items'])->toBe(['عطارد', 'الزهرة', 'الأرض'])
        ->and($by[9]['question']['spec']['pairs'])->toBe([['left' => 'مصر', 'right' => 'القاهرة'], ['left' => 'فرنسا', 'right' => 'باريس']])
        ->and($by[10]['question'])->toMatchArray(['type' => 'LONG', 'points' => 5])
        ->and($by[11]['question']['type'])->toBe('FILE')
        // The empty line is not a row at all.
        ->and($by->has(12))->toBeFalse()
        ->and($by[13])->toMatchArray(['state' => 'duplicate', 'same_as' => 2])
        ->and($by[14]['state'])->toBe('existing')
        ->and($by[15])->toMatchArray(['state' => 'error', 'reason' => 'correct_missing'])
        ->and($by[16])->toMatchArray(['state' => 'error', 'reason' => 'correct_unknown'])
        ->and($by[17])->toMatchArray(['state' => 'error', 'reason' => 'type_unknown'])
        ->and($by[18])->toMatchArray(['state' => 'error', 'reason' => 'prompt_missing'])
        ->and($by[19])->toMatchArray(['state' => 'error', 'reason' => 'points_invalid']);

    // The good rows go into the bank exactly as they were previewed.
    $good = collect($rows->json('rows'))->where('state', 'good')->pluck('question')->values()->all();
    $this->asTrainer()->postJson(BANK, ['questions' => $good])->assertCreated();
    $bank = bankRead();
    expect($bank['total'])->toBe(11)
        ->and(collect($bank['categories'])->pluck('count', 'name')->all())->toBe(['جغرافيا' => 1, 'حساب' => 2]);
});

it('reads a CSV with an answer in each column and the right one named by its letter', function () {
    $csv = "\xEF\xBB\xBFQuestion,A,B,C,D,Answer,Points\n"
        ."Largest planet?,Mars,Jupiter,Venus,Earth,B,3\n"
        ."\"Which are even?\",1,2,3,4,\"B, D\",\n"
        ."Sun is a star,,,,,TRUE,\n";
    $rows = bankPreview(UploadedFile::fake()->createWithContent('questions.csv', $csv))->assertOk()->json('rows');

    expect(array_column($rows, 'state'))->toBe(['good', 'good', 'good'])
        ->and(array_column($rows[0]['question']['options'], 'is_correct', 'text'))->toBe(['Mars' => false, 'Jupiter' => true, 'Venus' => false, 'Earth' => false])
        ->and($rows[0]['question']['points'])->toBe(3)
        ->and($rows[1]['question']['type'])->toBe('MULTIPLE')
        ->and(array_column($rows[1]['question']['options'], 'is_correct'))->toBe([false, true, false, true])
        ->and($rows[2]['question']['type'])->toBe('TRUE_FALSE');
});

it('refuses a file that is not a list of questions', function () {
    bankPreview(UploadedFile::fake()->createWithContent('questions.csv', ''))
        ->assertUnprocessable()->assertJsonPath('code', 'import_empty');
    bankPreview(UploadedFile::fake()->createWithContent('questions.xlsx', "PK\x03\x04 not a workbook"))
        ->assertUnprocessable()->assertJsonPath('code', 'import_unreadable');
    $long = "Question,Answer\n".implode('', array_map(fn (int $n): string => "Q{$n},yes\n", range(1, 301)));
    bankPreview(UploadedFile::fake()->createWithContent('questions.csv', $long))
        ->assertUnprocessable()->assertJsonPath('code', 'import_too_long');

    $teacher = $this->makeUser($this->academy, 'TEACHER');
    $this->asTrainer($teacher)->post('/api/courses/quizzes/import/preview',
        ['file' => UploadedFile::fake()->createWithContent('q.csv', "Question,Answer\nQ,yes\n")], ['Accept' => 'application/json'])->assertForbidden();
});

// ── a quiz copied to another course ──────────────────────────────────────────

it('copies a whole quiz to another course as a quiz lesson at its end, without its dates', function () {
    bankAdd([bankChoice('Science 1', 'Science')]);
    $this->saveQuiz([
        'title' => 'Final', 'pass_mark' => 80, 'max_attempts' => 2, 'duration_minutes' => 30, 'shuffle_questions' => true,
        'opens_at' => '2027-01-01T09:00', 'closes_at' => '2027-01-02T09:00',
        'draws' => [['category_id' => bankCategoryId('Science'), 'take' => 1]],
    ])->assertOk();
    $target = $this->asTrainer()->postJson('/api/courses', ['title' => 'Chemistry'])->json('courseId');
    $this->postJson("/api/courses/{$target}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $last = $this->postJson("/api/courses/{$target}/sections", ['title' => 'Unit 2'])->json('sectionId');
    $this->postJson("/api/courses/{$target}/lessons", ['section_id' => $last, 'type' => 'TEXT', 'title' => 'Read', 'body' => 'Words'])->assertCreated();

    $copy = $this->postJson("/api/courses/quizzes/{$this->quizId}/copy", ['course_id' => $target])->assertCreated()->json();

    $lessons = collect($this->getJson("/api/courses/{$target}")->json('sections'))->firstWhere('id', $last)['lessons'];
    expect(array_column($lessons, 'title'))->toBe(['Read', 'Final'])
        ->and($lessons[1])->toMatchArray(['id' => $copy['lessonId'], 'type' => 'QUIZ', 'quiz_id' => $copy['quizId']]);

    $made = $this->getJson("/api/courses/{$target}/quizzes/{$copy['quizId']}")->assertOk()->json();
    expect($made['quiz'])->toMatchArray([
        'title' => 'Final', 'pass_mark' => 80, 'max_attempts' => 2, 'duration_minutes' => 30, 'shuffle_questions' => true,
        'opens_at' => null, 'closes_at' => null,
    ])
        ->and(array_column($made['questions'], 'prompt'))->toBe(['2+2?', 'Pick the primes'])
        ->and(array_column($made['questions'][1]['options'], 'is_correct'))->toBe([true, true, false])
        ->and($made['draws'][0])->toMatchArray(['category' => 'Science', 'take' => 1]);

    // Two quizzes now: the first is as it was.
    $original = $this->readQuiz();
    expect(array_column($original['questions'], 'id'))->not->toContain($made['questions'][0]['id'])
        ->and($original['quiz']['opens_at'])->toBe('2027-01-01T09:00');

    // A course with no unit yet gets one for it.
    $bare = $this->postJson('/api/courses', ['title' => 'Biology'])->json('courseId');
    $this->postJson("/api/courses/quizzes/{$this->quizId}/copy", ['course_id' => $bare])->assertCreated();
    $sections = $this->getJson("/api/courses/{$bare}")->json('sections');
    expect($sections)->toHaveCount(1)->and($sections[0]['lessons'][0]['type'])->toBe('QUIZ');

    $elsewhere = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS']);
    $stranger = $this->makeUser($elsewhere, 'ACADEMY_OWNER');
    $this->asTrainer($stranger)->postJson("/api/courses/quizzes/{$this->quizId}/copy", ['course_id' => $target])->assertNotFound();
});
