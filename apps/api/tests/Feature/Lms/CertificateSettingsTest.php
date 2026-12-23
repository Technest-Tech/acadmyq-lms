<?php

declare(strict_types=1);

use App\Http\Controllers\CertificateTemplateController;
use App\Support\Lms\StorageSweep;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * What a course's certificate looks like and who gets one (docs/lms/v1 V1-11, step 7): the site's
 * choice, a course that differs from it, and a site that never chose.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->openQuizSite('certs');
});

/** @param array<string,mixed> $change */
function saveCertificate(array $change, ?string $courseId = null)
{
    return test()->asTrainer()->putJson('/api/courses/certificate-settings'.($courseId === null ? '' : "/{$courseId}"), $change);
}

/** The learner takes the course's only lesson. @return array<string,string> their headers */
function finishCourse(array $pick = [], string $email = 'sara@example.com'): array
{
    $t = test();
    $auth = $t->joinAs($email);
    $t->sit($auth, $pick ?: ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();

    return $auth;
}

function learnerCertificate(array $auth)
{
    return test()->asLearner($auth)->getJson('/api/learn/courses/'.test()->slug.'/certificate');
}

function signaturePicture(string $academyId, string $status = 'READY', string $kind = 'IMAGE'): string
{
    $id = (string) Str::uuid();
    test()->asAcademy($academyId);
    DB::table('media_assets')->insert([
        'id' => $id, 'academy_id' => $academyId, 'kind' => $kind, 'status' => $status,
        'storage_key' => "lms/{$academyId}/{$id}.png", 'size_bytes' => 100,
        'created_at' => now()->subDays(60), 'updated_at' => now()->subDays(60),
    ]);

    return $id;
}

// ── a site that chose nothing ────────────────────────────────────────────────
it('keeps today\'s certificate, word for word, for a site that never chose', function () {
    $auth = finishCourse();
    $site = DB::table('academies')->where('id', $this->academy)->value('name');

    $cert = learnerCertificate($auth)->assertOk();
    expect($cert->json('design'))->toBe(2)
        ->and($cert->json('logo_url'))->toBeNull()
        ->and($cert->json('signature_urls'))->toBe([null, null])
        ->and($cert->json('content'))->toMatchArray([
            'academyNameEn' => $site, 'academyNameAr' => $site,
            'titleEn' => 'Certificate of Completion', 'titleAr' => 'شهادة إتمام',
            'presentationEn' => 'This verified credential is proudly awarded to',
            'presentationAr' => 'تُمنح هذه الشهادة الموثّقة بكل فخر إلى',
            'bodyEn' => 'In recognition of successfully completing “Physics” and demonstrating exceptional commitment to learning.',
            'bodyAr' => 'تقديرًا لإتمام دورة «Physics» بنجاح وإظهار التزام متميّز بالتعلّم.',
            'signatoryNameEn' => $site, 'signatoryNameAr' => $site,
            'signatoryTitleEn' => 'Academic Administration', 'signatoryTitleAr' => 'الإدارة الأكاديمية',
            'signatory2NameEn' => '', 'signatory2TitleAr' => '',
            'accentColor' => '#12836a', 'showLogo' => false,
        ]);
});

it('tells the trainer what a site that never chose prints', function () {
    $this->asTrainer()->getJson('/api/courses/certificate-settings')->assertOk()
        ->assertJsonPath('site.enabled', true)
        ->assertJsonPath('site.design', 2)
        ->assertJsonPath('site.color', null)
        ->assertJsonPath('site.show_logo', false)
        ->assertJsonPath('site.min_quiz_average', null)
        ->assertJsonPath('defaults.text.title.ar', 'شهادة إتمام')
        ->assertJsonPath('defaults.text.body.en', 'In recognition of successfully completing “{course}” and demonstrating exceptional commitment to learning.')
        ->assertJsonPath('courses.0.title', 'Physics')
        ->assertJsonPath('courses.0.mode', 'SITE');
});

// ── the site's own choice ────────────────────────────────────────────────────
it('prints what the trainer chose, on the learner\'s certificate', function () {
    $picture = signaturePicture($this->academy);
    $saved = saveCertificate([
        'design' => 6, 'color' => '#7C3AED', 'show_logo' => true, 'signature_asset_id' => $picture,
        'text' => [
            'title' => ['ar' => 'شهادة اجتياز', 'en' => ''],
            'body' => ['ar' => 'أتمّ دورة {course} كاملة: ٢٠ ساعة.', 'en' => 'Completed {course}, 20 hours.'],
            'signer_name' => ['ar' => 'أ. كريم', 'en' => ''],
            'signer_title' => ['ar' => 'مدرّب الفيزياء', 'en' => ''],
            'signer2_name' => ['ar' => 'د. منى', 'en' => 'Dr. Mona'],
        ],
    ])->assertOk();
    expect($saved->json('site.design'))->toBe(6)
        ->and($saved->json('site.color'))->toBe('#7c3aed')
        ->and($saved->json('site.signature.id'))->toBe($picture)
        ->and($saved->json('site.signature.url'))->toBeString()
        ->and($saved->json('site.text.title.ar'))->toBe('شهادة اجتياز')
        ->and($saved->json('site.text.title.en'))->toBe('');

    $this->asTrainer()->putJson('/api/courses/site', ['brand' => ['logo_url' => 'https://cdn.test/logo.png']])->assertOk();

    $cert = learnerCertificate(finishCourse())->assertOk();
    expect($cert->json('design'))->toBe(6)
        ->and($cert->json('logo_url'))->toBe('https://cdn.test/logo.png')
        ->and($cert->json('signature_urls.0'))->toBeString()
        ->and($cert->json('signature_urls.1'))->toBeNull()
        ->and($cert->json('content'))->toMatchArray([
            'accentColor' => '#7c3aed', 'showLogo' => true,
            // Left empty in a language: the site's ready words in that language.
            'titleAr' => 'شهادة اجتياز', 'titleEn' => 'Certificate of Completion',
            'bodyAr' => 'أتمّ دورة Physics كاملة: ٢٠ ساعة.', 'bodyEn' => 'Completed Physics, 20 hours.',
            // A person's name is the same person in both.
            'signatoryNameAr' => 'أ. كريم', 'signatoryNameEn' => 'أ. كريم',
            'signatoryTitleAr' => 'مدرّب الفيزياء', 'signatoryTitleEn' => 'مدرّب الفيزياء',
            'signatory2NameEn' => 'Dr. Mona', 'signatory2TitleEn' => '',
        ]);
});

it('changes only what was sent, and writes it in the log', function () {
    saveCertificate(['design' => 4, 'text' => ['title' => ['ar' => 'شهادة']]])->assertOk();
    saveCertificate(['color' => '#112233'])->assertOk()
        ->assertJsonPath('site.design', 4)
        ->assertJsonPath('site.text.title.ar', 'شهادة')
        ->assertJsonPath('site.color', '#112233');
    saveCertificate(['color' => null])->assertOk()->assertJsonPath('site.color', null);

    $this->asAcademy($this->academy);
    expect(DB::table('audit_log')->where('action', 'course.certificate_settings')->count())->toBe(3);
});

it('offers a course every design, and the management system only its own nine', function () {
    $offered = $this->asTrainer()->getJson('/api/courses/certificate-settings')->assertOk()->json('designs');
    expect($offered)->toBe(range(1, 15))
        ->and(CertificateTemplateController::DESIGNS)->toBe(range(1, 9));

    foreach (range(10, 15) as $design) {
        saveCertificate(['design' => $design])->assertOk()->assertJsonPath('site.design', $design);
    }
    saveCertificate(['design' => 16])->assertStatus(422);
    expect(learnerCertificate(finishCourse())->json('design'))->toBe(15);
});

it('refuses a design, a colour or a picture that is not one', function () {
    saveCertificate(['design' => 99])->assertStatus(422);
    saveCertificate(['color' => 'red'])->assertStatus(422);
    saveCertificate(['min_quiz_average' => 101])->assertStatus(422);
    saveCertificate(['text' => ['title' => ['ar' => str_repeat('ش', 500)]]])->assertStatus(422);
    saveCertificate(['signature_asset_id' => (string) Str::uuid()])->assertStatus(422);
    saveCertificate(['signature_asset_id' => signaturePicture($this->academy, 'PENDING')])->assertStatus(422);
    saveCertificate(['signature_asset_id' => signaturePicture($this->academy, 'READY', 'AUDIO')])->assertStatus(422);

    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'other']);
    saveCertificate(['logo_asset_id' => signaturePicture($other)])->assertStatus(422);
});

// ── a course that differs ────────────────────────────────────────────────────
it('lets one course differ from the site, and go back to it', function () {
    saveCertificate(['design' => 6, 'min_quiz_average' => 90])->assertOk();
    // It starts from what the site prints, so only the difference has to be typed.
    saveCertificate(['mode' => 'OWN', 'text' => ['title' => ['ar' => 'شهادة الفيزياء']]], $this->courseId)->assertOk()
        ->assertJsonPath('courses.0.mode', 'OWN')
        ->assertJsonPath('courses.0.settings.design', 6)
        ->assertJsonPath('courses.0.settings.min_quiz_average', 90)
        ->assertJsonPath('courses.0.settings.text.title.ar', 'شهادة الفيزياء');
    // Its own from then on: the site moves, it stays.
    saveCertificate(['design' => 7])->assertOk();

    $auth = finishCourse();
    expect(learnerCertificate($auth)->json('design'))->toBe(6)
        ->and(learnerCertificate($auth)->json('content.titleAr'))->toBe('شهادة الفيزياء');

    saveCertificate(['mode' => 'SITE'], $this->courseId)->assertOk()
        ->assertJsonPath('courses.0.mode', 'SITE')
        ->assertJsonPath('courses.0.settings', null);
    expect(learnerCertificate(finishCourse(email: 'omar@example.com'))->json('design'))->toBe(7);
});

it('issues nothing for a course whose certificate is off, and promises nothing', function () {
    saveCertificate(['mode' => 'OFF'], $this->courseId)->assertOk()->assertJsonPath('courses.0.mode', 'OFF');

    $auth = $this->joinAs();
    $result = $this->sit($auth, $this::RIGHT)->assertOk();
    expect($result->json('certificate'))->toBeNull();
    learnerCertificate($auth)->assertStatus(404)->assertJsonPath('code', 'certificate_not_offered');

    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}")->assertOk()->assertJsonPath('course.certificate', false);
    $this->asLearner($auth)->getJson('/api/learn/site')->assertOk()->assertJsonPath('commerce.certificates', false);
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk()
        ->assertJsonPath('certificate.offered', false)->assertJsonPath('certificate.serial', null);

    // On again: a learner who had finished has it the next time they ask.
    saveCertificate(['mode' => 'SITE'], $this->courseId)->assertOk();
    $this->asLearner($auth)->getJson('/api/learn/site')->assertOk()->assertJsonPath('commerce.certificates', true);
    learnerCertificate($auth)->assertOk()->assertJsonPath('course_title', 'Physics');
});

it('leaves the certificates already given alone when they are switched off', function () {
    $auth = finishCourse();
    saveCertificate(['enabled' => false])->assertOk();

    learnerCertificate($auth)->assertOk();
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")->assertOk()
        ->assertJsonPath('certificate.offered', false);
    expect($this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")->json('certificate.serial'))->toBeString();
    // The site is off and one course is on by itself.
    saveCertificate(['mode' => 'OWN'], $this->courseId)->assertOk()->assertJsonPath('courses.0.settings.enabled', true);
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}")->assertJsonPath('course.certificate', true);
});

// ── the lowest average ───────────────────────────────────────────────────────
it('waits for the quiz average the trainer asked for', function () {
    $this->saveQuiz(['pass_mark' => 50, 'max_attempts' => null])->assertOk();
    saveCertificate(['min_quiz_average' => 80])->assertOk();

    $auth = $this->joinAs();
    // One of two right: 50 percent, which passes the quiz and finishes the course.
    expect($this->sit($auth, $this::HALF)->assertOk()->json('certificate'))->toBeNull();
    learnerCertificate($auth)->assertStatus(404)
        ->assertJsonPath('code', 'certificate_average_low')
        ->assertJsonPath('needed', 80)
        ->assertJsonPath('average', 50);
    $this->asLearner($auth)->getJson("/api/learn/courses/{$this->slug}/content")
        ->assertJsonPath('certificate.min_quiz_average', 80)
        ->assertJsonPath('certificate.quiz_average', 50);

    // A better try counts, whatever came before it.
    expect($this->sit($auth, $this::RIGHT)->assertOk()->json('certificate.serial'))->toBeString();
    learnerCertificate($auth)->assertOk();
});

it('asks for no average of a course without quizzes', function () {
    saveCertificate(['min_quiz_average' => 80])->assertOk();
    $course = $this->asTrainer()->postJson('/api/courses', ['title' => 'Reading'])->json('courseId');
    $section = $this->postJson("/api/courses/{$course}/sections", ['title' => 'One'])->json('sectionId');
    $lesson = $this->postJson("/api/courses/{$course}/lessons", [
        'section_id' => $section, 'type' => 'TEXT', 'title' => 'Notes', 'body' => 'x',
    ])->json('lessonId');
    $this->postJson("/api/courses/{$course}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->code = $this->postJson('/api/courses/codes/batch', ['course_ids' => [$course], 'count' => 1, 'max_redemptions' => 5])->json('codes.0.code');

    $auth = $this->joinAs();
    expect($this->asLearner($auth)->postJson("/api/learn/lessons/{$lesson}/progress", ['completed' => true])
        ->assertOk()->json('certificate.serial'))->toBeString();
});

// ── who may ──────────────────────────────────────────────────────────────────
it('belongs to whoever may manage the courses, and to their own academy', function () {
    $staff = $this->makeUser($this->academy, 'TEACHER');
    $this->asTrainer($staff)->getJson('/api/courses/certificate-settings')->assertStatus(403);
    $this->asTrainer($staff)->putJson('/api/courses/certificate-settings', ['design' => 5])->assertStatus(403);

    $otherId = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'elsewhere']);
    $other = $this->makeUser($otherId, 'ACADEMY_OWNER');
    saveCertificate(['design' => 8])->assertOk();
    $this->asTrainer($other)->getJson('/api/courses/certificate-settings')->assertOk()
        ->assertJsonPath('site.design', 2)->assertJsonPath('courses', []);
    $this->asTrainer($other)->putJson("/api/courses/certificate-settings/{$this->courseId}", ['mode' => 'OFF'])->assertStatus(404);
});

it('keeps the pictures of a certificate from the storage sweep', function () {
    $signature = signaturePicture($this->academy);
    $logo = signaturePicture($this->academy);
    $loose = signaturePicture($this->academy);
    saveCertificate(['signature2_asset_id' => $signature])->assertOk();
    saveCertificate(['mode' => 'OWN', 'logo_asset_id' => $logo], $this->courseId)->assertOk();

    $findings = collect(app(StorageSweep::class)->inspect($this->academy))->where('kind', StorageSweep::UNUSED_ASSET);
    expect($findings->pluck('asset_id')->all())->toContain($loose)->not->toContain($signature)->not->toContain($logo);
});
