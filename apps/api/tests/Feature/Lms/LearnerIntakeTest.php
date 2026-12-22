<?php

declare(strict_types=1);

use App\Jobs\SendLmsMailJob;
use App\Jobs\SendLmsWhatsAppJob;
use App\Services\Lms\LearnerIntake;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * Students a trainer adds by hand or from a file (docs/lms/v1 V1-10).
 *
 * What these cases defend: the student chooses the password and the trainer never sees the link; an
 * email that has an account is given the course and not made twice; a list that does not fit is
 * refused whole; and a file is read as people really save one.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Queue::fake();

    $this->academy = $this->createAcademy(modules: ['LMS', 'WHATSAPP'], overrides: [
        'name' => 'Noor', 'client_type' => 'LMS', 'subdomain' => 'noor-intake', 'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');

    $this->enterAcademyAsSuperAdmin($this->academy);
    $this->photo = intakeCourse($this->academy, 'Photo', 'PUBLISHED');
    $this->light = intakeCourse($this->academy, 'Light', 'PUBLISHED');
    $this->draft = intakeCourse($this->academy, 'Soon', 'DRAFT');
    $this->clearTenantContext();
    Sanctum::actingAs($this->owner);

    /** A request from the learner site. */
    $this->site = function (?string $token = null) {
        $this->app['auth']->forgetGuards();

        return $this->flushHeaders()->withHeaders(['X-Academy' => 'noor-intake'] + ($token === null ? [] : ['Authorization' => "Bearer {$token}"]));
    };
    $this->staff = function () {
        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        Sanctum::actingAs($this->owner);

        return $this;
    };
    /** Look into the tables as the academy. */
    $this->look = function (callable $read) {
        $this->asAcademy($this->academy);
        $answer = $read();
        $this->clearTenantContext();

        return $answer;
    };
    $this->preview = fn (UploadedFile $file) => $this->post('/api/courses/learners/import/preview', ['file' => $file], ['Accept' => 'application/json']);
    $this->module = function (string $module, array $change): void {
        $changed = ($this->look)(fn () => DB::table('module_subscriptions')->where('module', $module)->update($change));
        expect($changed)->toBe(1);
    };
    $this->limit = fn (int $seats) => ($this->module)('LMS', ['overrides' => json_encode(['limits' => ['maxLearners' => $seats]])]);
});

function intakeCourse(string $academyId, string $title, string $status): string
{
    [$id, $section] = [(string) Str::uuid(), (string) Str::uuid()];
    DB::table('courses')->insert(['id' => $id, 'academy_id' => $academyId, 'title' => $title, 'slug' => strtolower($title),
        'status' => $status, 'published_at' => $status === 'PUBLISHED' ? now() : null, 'price_minor' => 40000, 'checkout_enabled' => true]);
    DB::table('course_sections')->insert(['id' => $section, 'academy_id' => $academyId, 'course_id' => $id, 'title' => 'One', 'position' => 1]);
    DB::table('lessons')->insert(['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'course_id' => $id,
        'section_id' => $section, 'title' => 'First', 'type' => 'TEXT', 'body' => 'Hi', 'position' => 1]);

    return $id;
}

/** @return list<array<string, mixed>> the emails of one template, in the order they were queued */
function intakeMails(string $template): array
{
    return Queue::pushed(SendLmsMailJob::class, fn (SendLmsMailJob $job): bool => $job->notice['template'] === $template)
        ->map(fn (SendLmsMailJob $job): array => $job->notice + ['to' => $job->to, 'delay' => $job->delay])->values()->all();
}

function intakeCsv(string $text): UploadedFile
{
    return UploadedFile::fake()->createWithContent('students.csv', $text);
}

/**
 * A workbook as Excel writes one: shared strings, numbers as numbers, and a first sheet that is not `sheet1.xml`.
 *
 * @param  list<list<string|int|float|null>>  $rows
 */
function intakeWorkbook(array $rows, string $sheetHead = ''): UploadedFile
{
    $strings = [];
    $body = '';
    foreach ($rows as $r => $cells) {
        $body .= '<row r="'.($r + 1).'">';
        foreach ($cells as $c => $value) {
            if ($value === null) {
                continue;
            }
            $at = chr(65 + $c).($r + 1);
            if (is_string($value)) {
                $strings[] = '<si><r><t xml:space="preserve">'.htmlspecialchars($value, ENT_XML1).'</t></r><rPh sb="0" eb="1"><t>aid</t></rPh></si>';
                $body .= "<c r=\"{$at}\" t=\"s\"><v>".(count($strings) - 1).'</v></c>';
            } else {
                $body .= "<c r=\"{$at}\" s=\"1\"><v>".(is_float($value) ? sprintf('%.9E', $value) : $value).'</v></c>';
            }
        }
        $body .= '</row>';
    }
    $ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    $rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    $path = tempnam(sys_get_temp_dir(), 'intake').'.xlsx';
    $zip = new ZipArchive;
    $zip->open($path, ZipArchive::CREATE);
    $zip->addFromString('xl/workbook.xml', "<?xml version=\"1.0\"?><workbook {$ns} xmlns:r=\"{$rel}\"><sheets><sheet name=\"الطلاب\" sheetId=\"4\" r:id=\"rId7\"/><sheet name=\"Old\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
    $zip->addFromString('xl/_rels/workbook.xml.rels', "<?xml version=\"1.0\"?><Relationships><Relationship Id=\"rId1\" Type=\"{$rel}/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId7\" Type=\"{$rel}/worksheet\" Target=\"worksheets/sheet3.xml\"/></Relationships>");
    $zip->addFromString('xl/worksheets/sheet1.xml', "<?xml version=\"1.0\"?><worksheet {$ns}><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>wrong@sheet.test</t></is></c></row></sheetData></worksheet>");
    $zip->addFromString('xl/worksheets/sheet3.xml', "<?xml version=\"1.0\"?>{$sheetHead}<worksheet {$ns}><sheetData>{$body}</sheetData></worksheet>");
    $zip->addFromString('xl/sharedStrings.xml', "<?xml version=\"1.0\"?><sst {$ns}>".implode('', $strings).'</sst>');
    $zip->close();

    return new UploadedFile($path, 'students.xlsx', null, null, true);
}

// ── one student ──────────────────────────────────────────────────────────────

it('opens an account the student finishes: they choose the password, and the course is there', function () {
    $answer = $this->postJson('/api/courses/learners', [
        'full_name' => ' منى علي ', 'email' => ' Mona@Example.com ', 'phone' => '٠١٠٠ ١٢٣ ٤٥٦٧', 'course_ids' => [$this->photo, $this->draft],
    ])->assertCreated()->assertJsonPath('status', 'created');
    // The link is the student's: the trainer's answer has no trace of it.
    expect($answer->json())->toHaveKeys(['status', 'learner_id'])->toHaveCount(2);

    [$mail] = intakeMails('account_ready');
    expect($mail['to'])->toBe('mona@example.com')
        ->and($mail['heading'])->toBe('أهلاً منى علي')
        ->and(implode(' ', $mail['lines']))->toContain('mona@example.com')->toContain('7 أيام')->not->toContain(':')
        // The draft is theirs already and is not announced.
        ->and($mail['facts'])->toBe([['المفتوح لك', 'Photo']]);
    parse_str((string) parse_url($mail['button']['url'], PHP_URL_QUERY), $query);
    expect($mail['button']['url'])->toContain('/reset-password?token=')->and($query['new'])->toBe('1');

    $row = ($this->look)(fn () => DB::table('learners')->where('email', 'mona@example.com')->first());
    expect($row->phone)->toBe('+201001234567')->and($row->last_login_at)->toBeNull();

    // Six days later it still works, once.
    $this->travel(6)->days();
    $spend = fn () => ($this->site)()->postJson('/api/learn/auth/reset-password',
        ['token' => $query['token'], 'password' => 'my-own-pass', 'password_confirmation' => 'my-own-pass']);
    $spend()->assertOk();
    $spend()->assertStatus(422)->assertJsonPath('code', 'reset_link_invalid');

    $token = ($this->site)()->postJson('/api/learn/auth/login', ['email' => 'mona@example.com', 'password' => 'my-own-pass'])->assertOk()->json('token');
    expect(($this->site)($token)->getJson('/api/learn/me')->json('enrolled_course_ids'))->toEqualCanonicalizing([$this->photo, $this->draft]);
});

it('lets the first link run out after a week', function () {
    $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com'])->assertCreated();
    parse_str((string) parse_url(intakeMails('account_ready')[0]['button']['url'], PHP_URL_QUERY), $query);
    $this->travel(8)->days();
    ($this->site)()->postJson('/api/learn/auth/reset-password',
        ['token' => $query['token'], 'password' => 'my-own-pass', 'password_confirmation' => 'my-own-pass'])
        ->assertStatus(422)->assertJsonPath('code', 'reset_link_invalid');
});

it('gives an account that is there the course, and does not make it twice', function () {
    ($this->site)()->postJson('/api/learn/auth/register', ['full_name' => 'Mona Ali', 'email' => 'mona@example.com', 'password' => 'secret-pass-1'])->assertCreated();
    ($this->staff)();
    $add = fn (array $courses) => $this->postJson('/api/courses/learners', ['full_name' => 'Somebody', 'email' => 'MONA@example.com', 'course_ids' => $courses])->assertOk();

    $id = $add([$this->photo])->assertJsonPath('status', 'opened')->json('learner_id');
    $add([$this->photo])->assertJsonPath('status', 'unchanged');
    $add([])->assertJsonPath('status', 'unchanged');
    // Something new that is not on the site yet: theirs, and nothing to say today.
    $add([$this->draft])->assertJsonPath('status', 'opened');

    expect(intakeMails('account_ready'))->toBe([])->and(intakeMails('course_opened'))->toHaveCount(1)
        ->and(intakeMails('course_opened')[0]['facts'])->toBe([['المفتوح لك', 'Photo']])
        ->and(intakeMails('course_opened')[0]['button']['url'])->toEndWith('/me');
    expect(($this->look)(fn () => DB::table('learners')->pluck('full_name')->all()))->toBe(['Mona Ali']);

    // Taken away, then picked again: it comes back with the day it was first opened.
    $this->postJson("/api/courses/learners/{$id}/enrollment", ['course_id' => $this->photo, 'status' => 'REVOKED'])->assertOk();
    $first = ($this->look)(fn () => DB::table('enrollments')->where('course_id', $this->photo)->value('enrolled_at'));
    $this->travel(3)->days();
    $add([$this->photo])->assertJsonPath('status', 'opened');
    $after = ($this->look)(fn () => DB::table('enrollments')->where('course_id', $this->photo)->first());
    expect($after->status)->toBe('ACTIVE')->and($after->enrolled_at)->toBe($first);
});

it('says which field is wrong, and writes nothing', function (array $typed, string $field, string $code) {
    $this->postJson('/api/courses/learners', $typed + ['full_name' => 'Mona', 'email' => 'mona@example.com'])
        ->assertStatus(422)->assertJsonPath('code', $code)->assertJsonStructure(['errors' => [$field]]);
    expect(($this->look)(fn () => DB::table('learners')->count()))->toBe(0);
    Queue::assertNothingPushed();
})->with([
    'no name' => [['full_name' => ' '], 'full_name', 'learner_name_missing'],
    'no email' => [['email' => ''], 'email', 'learner_email_missing'],
    'not an email' => [['email' => 'mona@'], 'email', 'learner_email_invalid'],
    'not a phone' => [['phone' => 'call me'], 'phone', 'learner_phone_invalid'],
    'a course that is not here' => [['course_ids' => ['0193a000-0000-7000-8000-000000000001']], 'course_ids', 'course_gone'],
]);

it('refuses a blocked student, a full site and a site whose plan ended', function () {
    $id = $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com'])->json('learner_id');
    ($this->limit)(1);
    $this->postJson('/api/courses/learners', ['full_name' => 'Ali', 'email' => 'ali@example.com'])
        ->assertStatus(402)->assertJsonPath('code', 'learner_limit_reached')->assertJsonPath('needed', 1)->assertJsonPath('left', 0);
    // Full, and still able to open a course for somebody who is in.
    $this->postJson('/api/courses/learners', ['email' => 'mona@example.com', 'course_ids' => [$this->photo]])->assertOk();

    $this->postJson("/api/courses/learners/{$id}/status", ['status' => 'BLOCKED'])->assertOk();
    $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com'])
        ->assertStatus(422)->assertJsonPath('code', 'learner_blocked');
    $this->postJson("/api/courses/learners/{$id}/invite")->assertStatus(422)->assertJsonPath('code', 'learner_blocked');

    // The studio is shut with the plan; the rule under it holds on its own as well.
    ($this->limit)(50);
    ($this->module)('LMS', ['status' => 'PAUSED']);
    $this->postJson('/api/courses/learners', ['full_name' => 'Ali', 'email' => 'ali@example.com'])->assertStatus(402);
    $refusal = ($this->look)(function () {
        try {
            app(LearnerIntake::class)->add($this->academy, [['full_name' => 'Ali', 'email' => 'ali@example.com']], []);
        } catch (HttpResponseException $e) {
            return $e->getResponse()->getData(true)['code'];
        }
    });
    expect($refusal)->toBe('site_lapsed')
        ->and(($this->look)(fn () => DB::table('learners')->count()))->toBe(1);
});

it('keeps it to people who may let others in', function () {
    Sanctum::actingAs($this->makeUser($this->academy, 'TEACHER', ['email' => 'helper@noor.test']));
    $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com'])->assertForbidden();
    ($this->preview)(intakeCsv("email\na@b.co"))->assertForbidden();
    $this->postJson('/api/courses/learners/import', ['rows' => [['email' => 'a@b.co', 'full_name' => 'A']]])->assertForbidden();
});

it('sends the link again, and leaves room for a forgotten password', function () {
    $id = $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com'])->json('learner_id');
    $this->postJson("/api/courses/learners/{$id}/invite")->assertStatus(429)->assertJsonPath('code', 'invite_just_sent');
    foreach (range(1, 6) as $ignored) {
        $this->travel(2)->minutes();
        $this->postJson("/api/courses/learners/{$id}/invite")->assertOk();
    }
    expect(intakeMails('account_ready'))->toHaveCount(7);
    expect(($this->look)(fn () => DB::table('learner_password_resets')->whereNull('used_at')->count()))->toBe(2);

    ($this->site)()->postJson('/api/learn/auth/forgot-password', ['email' => 'mona@example.com'])->assertStatus(202);
    expect(intakeMails('password_reset'))->toHaveCount(1);
});

// ── a list ───────────────────────────────────────────────────────────────────

it('shows what a file would do before anything is written', function () {
    ($this->site)()->postJson('/api/learn/auth/register', ['full_name' => 'Old Friend', 'email' => 'old@example.com', 'password' => 'secret-pass-1'])->assertCreated();
    ($this->staff)();
    ($this->limit)(3);

    $answer = ($this->preview)(intakeWorkbook([
        ['كشف طلاب ديسمبر'],
        ['م', 'اسم الطالب', 'رقم الواتساب', 'البريد الإلكتروني'],
        [1, 'منى علي', 1001234567.0, 'mona@example.com'],
        [2, 'Omar', '01112223334', "omar@example.com\u{200F} "],
        [3, 'منى مرة تانية', null, 'MONA@example.com'],
        [4, 'Old', null, 'old@example.com'],
        [5, null, null, 'noname@example.com'],
        [6, 'Typo', null, 'typo@example'],
        [7, 'Bad phone', '12', 'bad@example.com'],
        [8, 'No email', '01000000001'],
        [null, null, null],
    ]))->assertOk();

    expect(collect($answer->json('rows'))->map(fn ($r) => [$r['line'], $r['state'], $r['reason'], $r['same_as']])->all())->toBe([
        [3, 'new', null, null],
        [4, 'new', null, null],
        [5, 'duplicate', null, 3],
        [6, 'existing', null, null],
        [7, 'error', 'name_missing', null],
        [8, 'error', 'email_invalid', null],
        [9, 'error', 'phone_invalid', null],
        [10, 'error', 'email_missing', null],
    ])
        ->and($answer->json('rows.0'))->toMatchArray(['full_name' => 'منى علي', 'phone' => '+201001234567', 'email' => 'mona@example.com'])
        ->and($answer->json('rows.1.email'))->toBe('omar@example.com')
        ->and($answer->json('counts'))->toEqual(['new' => 2, 'existing' => 1, 'duplicate' => 1, 'error' => 4])
        ->and($answer->json('seats'))->toBe(['limit' => 3, 'used' => 1, 'left' => 2])
        ->and($answer->json('fits'))->toBeTrue();
    expect(($this->look)(fn () => DB::table('learners')->count()))->toBe(1);

    $done = $this->postJson('/api/courses/learners/import', [
        'rows' => array_map(fn (array $r) => array_intersect_key($r, array_flip(['line', 'full_name', 'email', 'phone'])), $answer->json('rows')),
        'course_ids' => [$this->photo, $this->light],
    ])->assertOk();
    expect($done->json())->toBe(['created' => 2, 'opened' => 1, 'unchanged' => 0, 'skipped' => 5]);
    expect(($this->look)(fn () => DB::table('enrollments')->where('status', 'ACTIVE')->count()))->toBe(6)
        ->and(($this->look)(fn () => DB::table('course_orders')->count()))->toBe(0);

    // One each, a second apart, and everybody has a link of their own.
    $mails = intakeMails('account_ready');
    expect(array_column($mails, 'to'))->toBe(['mona@example.com', 'omar@example.com'])
        ->and(array_column($mails, 'delay'))->toBe([null, 1])
        ->and($mails[0]['button']['url'])->not->toBe($mails[1]['button']['url'])
        ->and(intakeMails('course_opened')[0]['to'])->toBe('old@example.com');
});

it('refuses a list that does not fit, whole', function () {
    ($this->limit)(2);
    $rows = array_map(fn (int $i) => ['full_name' => "S{$i}", 'email' => "s{$i}@example.com"], range(1, 3));
    $file = intakeCsv("name,email\n".implode("\n", array_map(fn ($r) => "{$r['full_name']},{$r['email']}", $rows)));
    ($this->preview)($file)->assertOk()->assertJsonPath('fits', false);
    $this->postJson('/api/courses/learners/import', ['rows' => $rows])
        ->assertStatus(402)->assertJsonPath('code', 'learner_limit_reached')->assertJsonPath('needed', 3)->assertJsonPath('left', 2);
    expect(($this->look)(fn () => DB::table('learners')->count()))->toBe(0);
    Queue::assertNothingPushed();
});

it('reads the ways people save a CSV', function (string $bytes, array $first) {
    expect(($this->preview)(intakeCsv($bytes))->assertOk()->json('rows.0'))->toMatchArray($first + ['state' => 'new']);
})->with([
    'UTF-8 with its mark, semicolons' => ["\xEF\xBB\xBFالاسم;الإيميل;الموبايل\r\n\"علي; محمد\";ali@example.com;01001234567\r\n",
        ['line' => 2, 'full_name' => 'علي; محمد', 'email' => 'ali@example.com', 'phone' => '+201001234567']],
    'Arabic Windows' => [(string) iconv('UTF-8', 'CP1256', "الاسم,البريد\nعلي محمد,ali@example.com\n"), ['full_name' => 'علي محمد', 'phone' => null]],
    'Unicode text' => ["\xFF\xFE".mb_convert_encoding("Name\tE-mail\nعلي\tali@example.com\n", 'UTF-16LE', 'UTF-8'), ['full_name' => 'علي', 'email' => 'ali@example.com']],
    'no headings' => ["ali@example.com,01001234567,Ali\nmona@example.com,01001234568,Mona\n", ['line' => 1, 'full_name' => 'Ali', 'phone' => '+201001234567']],
]);

it('says what is wrong with a file it cannot take', function (Closure $file, string $code) {
    ($this->preview)($file())->assertStatus(422)->assertJsonPath('code', $code);
})->with([
    'empty' => [fn () => intakeCsv("name,email\n"), 'import_empty'],
    'no emails' => [fn () => intakeCsv("name,phone\nAli,01001234567\n"), 'import_no_email'],
    'too long' => [fn () => intakeCsv("name,email\n".implode("\n", array_map(fn ($i) => "S,s{$i}@example.com", range(1, 1001)))), 'import_too_long'],
    'a picture' => [fn () => UploadedFile::fake()->image('list.png'), 'import_unreadable'],
    'entities' => [fn () => intakeWorkbook([['email'], ['a@example.com']], '<!DOCTYPE x [<!ENTITY a "b">]>'), 'import_unreadable'],
    'the old Excel format' => [fn () => intakeCsv("\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1".str_repeat("\0", 512)), 'import_unreadable'],
]);

it('tells the students on WhatsApp too where the trainer switched that on, with room between them', function () {
    $rows = [['full_name' => 'Mona', 'email' => 'mona@example.com', 'phone' => '01001234567'],
        ['full_name' => 'No phone', 'email' => 'none@example.com'], ['full_name' => 'Ali', 'email' => 'ali@example.com', 'phone' => '01001234568']];
    $this->postJson('/api/courses/learners/import', ['rows' => $rows])->assertOk();
    Queue::assertNotPushed(SendLmsWhatsAppJob::class);

    $this->putJson('/api/courses/whatsapp-messages', ['enabled' => true])->assertOk();
    $this->postJson('/api/courses/learners/import', ['rows' => $rows, 'course_ids' => [$this->photo]])->assertOk();
    $sent = Queue::pushed(SendLmsWhatsAppJob::class)->values();
    expect($sent->pluck('phone')->all())->toBe(['+201001234567', '+201001234568'])
        ->and($sent->pluck('delay')->all())->toBe([null, 20])
        ->and($sent[0]->message)->toContain('Photo')->toContain('/me')->not->toContain(':name');

    // The switch stays on and says nothing once WhatsApp is no longer in the plan.
    ($this->module)('WHATSAPP', ['status' => 'PAUSED']);
    $this->postJson('/api/courses/learners/import', ['rows' => $rows, 'course_ids' => [$this->light]])->assertOk()->assertJsonPath('opened', 3);
    expect(Queue::pushed(SendLmsWhatsAppJob::class))->toHaveCount(2);
});

it('lists what the export needs', function () {
    $this->postJson('/api/courses/learners', ['full_name' => 'Mona', 'email' => 'mona@example.com', 'course_ids' => [$this->photo, $this->light]])->assertCreated();
    $row = $this->getJson('/api/courses/learners')->assertOk()->json('learners.0');
    expect($row['course_titles'])->toEqualCanonicalizing(['Photo', 'Light'])->and($row['created_at'])->toBeString();
});
