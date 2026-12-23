<?php

declare(strict_types=1);

use App\Mail\LmsNotice;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * The trainer's own list of certificates: finding one, printing several, giving one by hand, taking
 * one back and putting it right (docs/lms/v1 V1-11, step 9).
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Mail::fake();
    $this->openQuizSite('register');
});

const REGISTER = '/api/courses/certificates';

/** Someone who finished the course and holds its certificate. @return array<string,string> their headers */
function holder(string $email = 'sara@example.com', string $name = 'Sara Ali'): array
{
    $auth = test()->joinAs($email, $name);
    test()->sit($auth, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();

    return $auth;
}

function registerOf(array $filters = [])
{
    return test()->asTrainer()->getJson(REGISTER.'?'.http_build_query($filters))->assertOk();
}

/** The certificate of the learner with this email, as the trainer's list has it. @return array<string,mixed> */
function certificateOf(string $email = 'sara@example.com'): array
{
    return registerOf(['search' => $email])->json('certificates.0');
}

function learnerCalled(string $email): string
{
    test()->asAcademy(test()->academy);

    return (string) DB::table('learners')->where('academy_id', test()->academy)->where('email', $email)->value('id');
}

/** A second course, which the learner is enrolled in when `$email` is given. @return array{id: string, slug: string} */
function secondCourse(?string $email = null): array
{
    $id = test()->asTrainer()->postJson('/api/courses', ['title' => 'Chemistry'])->assertCreated()->json('courseId');
    $section = test()->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
    foreach (['One', 'Two'] as $title) {
        test()->postJson("/api/courses/{$id}/lessons", ['section_id' => $section, 'type' => 'TEXT', 'title' => $title, 'body' => 'Words'])->assertCreated();
    }
    test()->postJson("/api/courses/{$id}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $slug = (string) test()->getJson("/api/courses/{$id}")->json('course.slug');
    if ($email !== null) {
        $learner = learnerCalled($email);
        DB::table('enrollments')->insert(['id' => (string) Str::uuid(), 'academy_id' => test()->academy, 'learner_id' => $learner, 'course_id' => $id, 'status' => 'ACTIVE', 'enrolled_at' => now()]);
    }

    return ['id' => $id, 'slug' => $slug];
}

/** @return list<string> what the audit log has about certificates, oldest first */
function certificateLog(): array
{
    test()->asAcademy(test()->academy);

    return DB::table('audit_log')->where('academy_id', test()->academy)->where('action', 'like', 'course_certificate.%')
        ->orderBy('created_at')->pluck('action')->all();
}

// ── the list ─────────────────────────────────────────────────────────────────
it('lists every certificate, and finds one by name, email or number', function () {
    holder();
    holder('omar@example.com', 'Omar Nabil');
    // One test is one transaction, and one transaction has one moment.
    DB::table('course_certificates')->where('learner_id', learnerCalled('sara@example.com'))->update(['issued_at' => now()->subDay()]);

    $list = registerOf();
    expect($list->json('total'))->toBe(2)
        ->and($list->json('counts'))->toBe(['all' => 2, 'valid' => 2, 'revoked' => 0])
        ->and($list->json('certificates.0'))->toMatchArray([
            'learner_name' => 'Omar Nabil', 'learner_email' => 'omar@example.com', 'course_title' => 'Physics',
            'course_id' => $this->courseId, 'status' => 'VALID', 'revoked_on' => null, 'revoked_reason' => null,
        ])
        ->and($list->json('certificates.0.issued_on'))->toMatch('/^\d{4}-\d{2}-\d{2}$/');

    expect(registerOf(['search' => 'omar nab'])->json('certificates.*.learner_name'))->toBe(['Omar Nabil'])
        ->and(registerOf(['search' => 'SARA@'])->json('certificates.*.learner_name'))->toBe(['Sara Ali']);
    $serial = (string) $list->json('certificates.1.serial');
    expect(registerOf(['search' => strtolower($serial)])->json('certificates.*.serial'))->toBe([$serial])
        // A sign that means "anything" to the database is a letter like any other here.
        ->and(registerOf(['search' => '%'])->json('total'))->toBe(0);
});

it('narrows the list to one course or one state, and counts what is left', function () {
    holder();
    $other = secondCourse('sara@example.com');
    $this->asTrainer()->postJson(REGISTER, ['learner_id' => learnerCalled('sara@example.com'), 'course_id' => $other['id']])->assertCreated();
    $physics = registerOf(['course_id' => $this->courseId])->json('certificates.0.id');
    $this->asTrainer()->postJson(REGISTER."/{$physics}/revoke", ['reason' => 'Shared the account'])->assertOk();

    expect(registerOf(['course_id' => $other['id']])->json('certificates.*.course_title'))->toBe(['Chemistry'])
        ->and(registerOf(['status' => 'REVOKED'])->json('certificates.*.course_title'))->toBe(['Physics'])
        ->and(registerOf(['status' => 'VALID'])->json('certificates.*.course_title'))->toBe(['Chemistry'])
        // The tabs say how many each would show.
        ->and(registerOf(['status' => 'VALID'])->json('counts'))->toBe(['all' => 2, 'valid' => 1, 'revoked' => 1])
        ->and(registerOf(['course_id' => $other['id']])->json('counts'))->toBe(['all' => 1, 'valid' => 1, 'revoked' => 0])
        ->and(collect(registerOf()->json('courses'))->pluck('title')->all())->toBe(['Chemistry', 'Physics']);
});

it('gives fifty at a time, and all of them for a file', function () {
    $this->asAcademy($this->academy);
    foreach (range(1, 53) as $n) {
        $learner = (string) Str::uuid();
        DB::table('learners')->insert(['id' => $learner, 'academy_id' => $this->academy, 'full_name' => "Learner {$n}", 'email' => "l{$n}@example.com", 'password' => 'x', 'status' => 'ACTIVE']);
        DB::table('course_certificates')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'learner_id' => $learner, 'course_id' => $this->courseId,
            'serial' => 'C-TEST-TEST-'.str_pad((string) $n, 4, '0', STR_PAD_LEFT), 'issued_at' => now()->subMinutes($n),
        ]);
    }

    $first = registerOf();
    expect($first->json('certificates'))->toHaveCount(50)
        ->and($first->json('total'))->toBe(53)
        ->and($first->json('certificates.0.learner_name'))->toBe('Learner 1');
    expect(registerOf(['offset' => 50])->json('certificates.*.learner_name'))->toBe(['Learner 51', 'Learner 52', 'Learner 53'])
        ->and(registerOf(['all' => 1])->json('certificates'))->toHaveCount(53)
        ->and(registerOf(['all' => 1, 'search' => 'Learner 5'])->json('certificates'))->toHaveCount(5);
});

it('draws several at once, in the order asked, and never a revoked one', function () {
    holder();
    holder('omar@example.com', 'Omar Nabil');
    holder('mona@example.com', 'Mona Adel');
    $ids = array_map(fn (string $email): string => certificateOf($email)['id'], ['mona@example.com', 'sara@example.com', 'omar@example.com']);
    $this->asTrainer()->postJson(REGISTER."/{$ids[2]}/revoke", ['reason' => 'By mistake'])->assertOk();

    $drawn = $this->asTrainer()->getJson(REGISTER.'/print?'.http_build_query(['ids' => $ids]))->assertOk();
    expect($drawn->json('certificates.*.learner_name'))->toBe(['Mona Adel', 'Sara Ali'])
        ->and($drawn->json('certificates.0.id'))->toBe($ids[0])
        ->and($drawn->json('certificates.0.content.titleEn'))->toBe('Certificate of Completion')
        ->and($drawn->json('certificates.0'))->toHaveKeys(['serial', 'issued_on', 'verify_url', 'design', 'signature_urls']);

    $this->asTrainer()->getJson(REGISTER.'/print?'.http_build_query(['ids' => array_map(fn (): string => (string) Str::uuid(), range(1, 51))]))
        ->assertStatus(422);
});

// ── by hand ──────────────────────────────────────────────────────────────────
it('knows who studies a course and has no certificate for it', function () {
    holder();
    $this->joinAs('omar@example.com', 'Omar Nabil');
    $this->joinAs('mona@example.com', 'Mona Adel');
    learnerCalled('mona@example.com');
    DB::table('enrollments')->where('learner_id', learnerCalled('mona@example.com'))->update(['status' => 'REVOKED']);

    $answer = $this->asTrainer()->getJson(REGISTER.'/candidates?'.http_build_query(['course_id' => $this->courseId]))->assertOk();
    expect($answer->json('learners'))->toBe([[
        'id' => learnerCalled('omar@example.com'), 'full_name' => 'Omar Nabil', 'email' => 'omar@example.com',
        'lessons_done' => 0, 'lessons_total' => 1,
    ]]);
    expect($this->asTrainer()->getJson(REGISTER.'/candidates?'.http_build_query(['course_id' => $this->courseId, 'search' => 'nobody']))->json('learners'))->toBe([]);
});

it('issues one by hand, whatever the learner has finished and whatever the course gives', function () {
    $auth = $this->joinAs('omar@example.com', 'Omar Nabil');
    $this->asTrainer()->putJson('/api/courses/certificate-settings', ['enabled' => false, 'design' => 6])->assertOk();

    $made = $this->asTrainer()->postJson(REGISTER, ['learner_id' => learnerCalled('omar@example.com'), 'course_id' => $this->courseId])->assertCreated();
    expect($made->json('certificate'))->toMatchArray(['learner_name' => 'Omar Nabil', 'status' => 'VALID'])
        ->and($made->json('certificate.serial'))->toStartWith('C-');

    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk()
        ->assertJsonPath('serial', $made->json('certificate.serial'))->assertJsonPath('design', 6);
    // The player says so, though the course is not finished and gives none by itself.
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk()
        ->assertJsonPath('certificate.serial', $made->json('certificate.serial'));
    $told = Mail::sent(LmsNotice::class, fn (LmsNotice $mail) => $mail->notice['template'] === 'certificate' && $mail->hasTo('omar@example.com'));
    expect($told)->toHaveCount(1)
        ->and($told->first()->notice['facts'][0][1])->toBe($made->json('certificate.serial'))
        ->and(certificateLog())->toBe(['course_certificate.issue']);
});

it('issues one for a learner of the course only, and one each', function () {
    holder();
    $sara = learnerCalled('sara@example.com');
    $other = secondCourse();

    $this->asTrainer()->postJson(REGISTER, ['learner_id' => $sara, 'course_id' => $other['id']])->assertStatus(422)->assertJsonPath('code', 'not_enrolled');
    $this->asTrainer()->postJson(REGISTER, ['learner_id' => $sara, 'course_id' => $this->courseId])->assertStatus(422)->assertJsonPath('code', 'certificate_exists');
    $id = certificateOf()['id'];
    $this->asTrainer()->postJson(REGISTER."/{$id}/revoke", ['reason' => 'By mistake'])->assertOk();
    $this->asTrainer()->postJson(REGISTER, ['learner_id' => $sara, 'course_id' => $this->courseId])->assertStatus(422)->assertJsonPath('code', 'certificate_revoked');
    expect(registerOf()->json('total'))->toBe(1);
});

// ── taking one back ──────────────────────────────────────────────────────────
it('takes one back with a reason that stays with the trainer, and gives no other', function () {
    $auth = holder();
    $row = certificateOf();
    $this->asTrainer()->postJson(REGISTER."/{$row['id']}/revoke", ['reason' => '   '])->assertStatus(422);

    $this->asTrainer()->postJson(REGISTER."/{$row['id']}/revoke", ['reason' => 'Shared the account'])->assertOk()
        ->assertJsonPath('certificate.status', 'REVOKED')->assertJsonPath('certificate.revoked_reason', 'Shared the account');
    expect(certificateOf())->toMatchArray(['status' => 'REVOKED', 'revoked_reason' => 'Shared the account'])
        ->and(certificateOf()['revoked_on'])->toMatch('/^\d{4}-\d{2}-\d{2}$/');

    // The learner is told, and not why.
    $page = $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertNotFound()->assertJsonPath('code', 'certificate_revoked');
    expect($page->getContent())->not->toContain('Shared the account');
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk()
        ->assertJsonPath('certificate.serial', null)->assertJsonPath('certificate.revoked', true);
    $this->asLearner($auth)->getJson('/api/learn/my-courses')->assertOk()->assertJsonPath('courses.0.certificate_issued_at', null);

    // Finishing again gives no second one.
    expect($this->sit($auth, $this::RIGHT)->json('certificate'))->toBeNull()
        ->and(registerOf()->json('total'))->toBe(1);
});

it('gives it back as it was', function () {
    $auth = holder();
    $before = $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk()->json();
    $id = certificateOf()['id'];
    $this->asTrainer()->postJson(REGISTER."/{$id}/revoke", ['reason' => 'By mistake'])->assertOk();
    // Asked twice, it is one act and the first reason stays.
    $this->asTrainer()->postJson(REGISTER."/{$id}/revoke", ['reason' => 'Again'])->assertOk()->assertJsonPath('certificate.revoked_reason', 'By mistake');

    $this->asTrainer()->postJson(REGISTER."/{$id}/restore")->assertOk()->assertJsonPath('certificate.status', 'VALID')->assertJsonPath('certificate.revoked_reason', null);
    $this->asTrainer()->postJson(REGISTER."/{$id}/restore")->assertOk();
    expect($this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk()->json())->toEqual($before)
        ->and(certificateLog())->toBe(['course_certificate.revoke', 'course_certificate.restore']);
});

it('counts the certificates that stand, in the studio and on the site', function () {
    holder();
    holder('omar@example.com', 'Omar Nabil');
    $this->asTrainer()->postJson(REGISTER.'/'.certificateOf()['id'].'/revoke', ['reason' => 'By mistake'])->assertOk();

    $this->asTrainer()->getJson('/api/courses/dashboard')->assertOk()->assertJsonPath('stats.certificates', 1);
    $this->flushHeaders();
    $this->withHeaders(['X-Academy' => 'register'])->getJson('/api/learn/site')->assertOk()->assertJsonPath('stats.certificates', 1);
});

// ── putting a name right ─────────────────────────────────────────────────────
it('corrects the name on the same number, and only on the certificate', function () {
    $auth = holder();
    $row = certificateOf();
    $this->asTrainer()->patchJson(REGISTER."/{$row['id']}", ['learner_name' => ' '])->assertStatus(422);
    $this->asTrainer()->patchJson(REGISTER."/{$row['id']}", ['learner_name' => 'سارة علي حسن'])->assertOk()
        ->assertJsonPath('certificate.learner_name', 'سارة علي حسن')->assertJsonPath('certificate.serial', $row['serial']);

    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/certificate")->assertOk()->assertJsonPath('learner_name', 'سارة علي حسن');
    $this->flushHeaders();
    $this->withHeaders(['X-Academy' => 'register'])->getJson("/api/learn/certificates/{$row['serial']}")->assertOk()->assertJsonPath('learner_name', 'سارة علي حسن');
    learnerCalled('sara@example.com');
    expect(DB::table('learners')->where('email', 'sara@example.com')->value('full_name'))->toBe('Sara Ali')
        // Found by the name printed on it, and by the learner's own.
        ->and(registerOf(['search' => 'سارة'])->json('total'))->toBe(1)
        ->and(registerOf(['search' => 'Sara Ali'])->json('total'))->toBe(1)
        ->and(certificateLog())->toBe(['course_certificate.rename']);
});

// ── who may ──────────────────────────────────────────────────────────────────
it('is read by whoever sees the learners, and changed by whoever manages the courses', function () {
    // The role builder belongs to the management product, so this client holds both.
    $academy = $this->createAcademy(modules: ['MANAGEMENT', 'LMS'], overrides: ['subdomain' => 'both']);
    $owner = $this->makeUser($academy, 'ACADEMY_OWNER');
    $code = $this->asTrainer($owner)->postJson('/api/roles', ['name' => 'Front desk', 'permissions' => ['learner.read']])->assertCreated()->json('code');
    $desk = $this->makeUser($academy, $code, ['email' => 'desk@both.test']);
    $teacher = $this->makeUser($academy, 'TEACHER', ['email' => 'teacher@both.test']);
    $id = (string) Str::uuid();
    $change = ['reason' => 'x', 'learner_name' => 'x', 'learner_id' => $id, 'course_id' => $id];

    foreach ([REGISTER, REGISTER."/print?ids[]={$id}"] as $url) {
        $this->asTrainer($desk)->getJson($url)->assertOk();
        $this->asTrainer($teacher)->getJson($url)->assertStatus(403);
    }
    foreach ([$desk, $teacher] as $user) {
        $this->asTrainer($user)->getJson(REGISTER."/candidates?course_id={$id}")->assertStatus(403);
        $this->asTrainer($user)->postJson(REGISTER, $change)->assertStatus(403);
        $this->asTrainer($user)->postJson(REGISTER."/{$id}/revoke", $change)->assertStatus(403);
        $this->asTrainer($user)->postJson(REGISTER."/{$id}/restore")->assertStatus(403);
        $this->asTrainer($user)->patchJson(REGISTER."/{$id}", $change)->assertStatus(403);
    }
});

it('does not see another site\'s certificates', function () {
    holder();
    $id = certificateOf()['id'];
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'elsewhere']);
    $stranger = $this->makeUser($other, 'ACADEMY_OWNER');

    expect($this->asTrainer($stranger)->getJson(REGISTER)->assertOk()->json('total'))->toBe(0)
        ->and($this->asTrainer($stranger)->getJson(REGISTER."/print?ids[]={$id}")->assertOk()->json('certificates'))->toBe([]);
    $this->asTrainer($stranger)->postJson(REGISTER."/{$id}/revoke", ['reason' => 'x'])->assertNotFound();
    $this->asTrainer($stranger)->postJson(REGISTER."/{$id}/restore")->assertNotFound();
    $this->asTrainer($stranger)->patchJson(REGISTER."/{$id}", ['learner_name' => 'x'])->assertNotFound();
    $this->asTrainer($stranger)->postJson(REGISTER, ['learner_id' => learnerCalled('sara@example.com'), 'course_id' => $this->courseId])->assertNotFound();
});
