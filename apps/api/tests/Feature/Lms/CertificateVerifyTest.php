<?php

declare(strict_types=1);

use App\Support\Lms\StorageSweep;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;
use Tests\Concerns\SitsQuizzes;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class, SitsQuizzes::class);

/**
 * An issued certificate does not change, and anyone holding it can check it (docs/lms/v1 V1-11, step 8).
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->openQuizSite('certs');
});

/** The learner finishes the course. @return array<string,string> their headers */
function earnCertificate(string $email = 'sara@example.com'): array
{
    $auth = test()->joinAs($email, 'Sara Ali');
    test()->sit($auth, ['2+2?' => ['4'], 'Pick the primes' => ['2', '3']])->assertOk();

    return $auth;
}

function earnedCertificate(array $auth)
{
    return test()->asLearner($auth)->getJson('/api/learn/courses/'.test()->slug.'/certificate')->assertOk();
}

/** A visitor with no account. */
function verifyCertificate(string $serial, string $site = 'certs')
{
    test()->flushSession();
    test()->flushHeaders();
    test()->clearTenantContext();

    return test()->withHeaders(['X-Academy' => $site])->getJson('/api/learn/certificates/'.$serial);
}

function chooseCertificate(array $change)
{
    return test()->asTrainer()->putJson('/api/courses/certificate-settings', $change)->assertOk();
}

/** The one certificate, as its row. */
function certificateRow(): object
{
    test()->asAcademy(test()->academy);

    return DB::table('course_certificates')->where('academy_id', test()->academy)->sole();
}

function sitePicture(string $academyId): string
{
    $id = (string) Str::uuid();
    test()->asAcademy($academyId);
    DB::table('media_assets')->insert([
        'id' => $id, 'academy_id' => $academyId, 'kind' => 'IMAGE', 'status' => 'READY',
        'storage_key' => "lms/{$academyId}/{$id}.png", 'size_bytes' => 100,
        'created_at' => now()->subDays(60), 'updated_at' => now()->subDays(60),
    ]);

    return $id;
}

// ── what was issued stays ────────────────────────────────────────────────────
it('keeps an issued certificate as it was, whatever changes later', function () {
    $signature = sitePicture($this->academy);
    chooseCertificate([
        'design' => 6, 'color' => '#7c3aed', 'show_logo' => true, 'signature_asset_id' => $signature,
        'text' => ['title' => ['ar' => 'شهادة اجتياز'], 'signer_name' => ['ar' => 'أ. كريم']],
    ]);
    $this->asTrainer()->putJson('/api/courses/site', ['brand' => ['logo_url' => 'https://cdn.test/old.png']])->assertOk();

    $auth = earnCertificate();
    $first = earnedCertificate($auth)->json();
    expect($first['design'])->toBe(6)
        ->and($first['content']['titleAr'])->toBe('شهادة اجتياز')
        ->and($first['logo_url'])->toBe('https://cdn.test/old.png')
        ->and($first['signature_urls'][0])->toBeString();

    // The trainer moves on to another design, another signature, another name and another logo; the
    // course is renamed and so is the learner.
    chooseCertificate(['design' => 1, 'color' => '#000000', 'signature_asset_id' => null, 'text' => ['title' => ['ar' => 'غيرها']]]);
    $this->asTrainer()->putJson('/api/courses/site', ['brand' => ['name' => 'New name', 'logo_url' => 'https://cdn.test/new.png']])->assertOk();
    $this->asAcademy($this->academy);
    DB::table('courses')->where('id', $this->courseId)->update(['title' => 'Chemistry']);
    DB::table('learners')->where('academy_id', $this->academy)->update(['full_name' => 'Somebody else']);
    Cache::flush();

    expect(earnedCertificate($auth)->json())->toEqual($first);
});

it('prints a certificate of before in today\'s words, not in the trainer\'s later ones', function () {
    $auth = earnCertificate();
    certificateRow();
    // What a row written before this step looks like.
    DB::table('course_certificates')->where('academy_id', $this->academy)->update([
        'learner_name' => null, 'course_title' => null, 'design' => null, 'content' => null,
    ]);
    chooseCertificate(['design' => 6, 'text' => ['title' => ['ar' => 'شهادة اجتياز', 'en' => 'Pass']]]);

    earnedCertificate($auth)
        ->assertJsonPath('design', 2)
        ->assertJsonPath('content.titleEn', 'Certificate of Completion')
        ->assertJsonPath('course_title', 'Physics')
        ->assertJsonPath('learner_name', 'Sara Ali');
    verifyCertificate((string) certificateRow()->serial)->assertOk()->assertJsonPath('learner_name', 'Sara Ali');
});

it('keeps the pictures of issued certificates from the storage sweep', function () {
    $signature = sitePicture($this->academy);
    $logo = sitePicture($this->academy);
    $loose = sitePicture($this->academy);
    chooseCertificate(['signature_asset_id' => $signature, 'show_logo' => true]);
    $this->asTrainer()->putJson('/api/courses/site', ['brand' => ['logo_url' => "https://cdn.test/lms/{$this->academy}/{$logo}.png"]])->assertOk();
    earnCertificate();
    // Nothing points at either any more, but the certificate that was issued.
    chooseCertificate(['signature_asset_id' => null, 'show_logo' => false]);
    $this->asTrainer()->putJson('/api/courses/site', ['brand' => ['logo_url' => '']])->assertOk();

    $this->clearTenantContext();
    $unused = collect(app(StorageSweep::class)->inspect($this->academy))->where('kind', StorageSweep::UNUSED_ASSET)->pluck('asset_id');
    expect($unused)->toContain($loose)->not->toContain($signature)->not->toContain($logo);
});

it('prints the day it was in the academy, wherever it is opened', function () {
    $auth = earnCertificate();
    $this->asAcademy($this->academy);
    DB::table('academies')->where('id', $this->academy)->update(['timezone' => 'Africa/Cairo']);
    // Half past midnight in Cairo, still the evening before in London.
    DB::table('course_certificates')->where('academy_id', $this->academy)->update(['issued_at' => '2026-12-23 22:30:00+00']);

    earnedCertificate($auth)->assertJsonPath('issued_on', '2026-12-24');
});

// ── anyone may check it ──────────────────────────────────────────────────────
it('answers anyone who holds the serial, with a name, a course and a day and nothing else', function () {
    $cert = earnedCertificate(earnCertificate());
    $serial = (string) $cert->json('serial');

    $answer = verifyCertificate($serial)->assertOk();
    expect($answer->json())->toBe([
        'status' => 'VALID',
        'serial' => $serial,
        'learner_name' => 'Sara Ali',
        'course_title' => 'Physics',
        'issued_on' => $cert->json('issued_on'),
    ]);
    // Typed by hand from the paper.
    verifyCertificate(strtolower($serial))->assertOk()->assertJsonPath('serial', $serial);
});

it('says a certificate was revoked, and that a serial was never issued', function () {
    $serial = (string) earnedCertificate(earnCertificate())->json('serial');
    certificateRow();
    DB::table('course_certificates')->where('academy_id', $this->academy)->update(['revoked_at' => now(), 'revoked_reason' => 'Shared the account']);

    $answer = verifyCertificate($serial)->assertOk()->assertJsonPath('status', 'REVOKED')->assertJsonPath('learner_name', 'Sara Ali');
    // Why is between the trainer and the learner.
    expect($answer->getContent())->not->toContain('Shared the account');
    verifyCertificate('C-AAAA-BBBB-CCCC')->assertNotFound()->assertJsonPath('code', 'certificate_not_found');
});

it('knows only its own site\'s certificates', function () {
    $serial = (string) earnedCertificate(earnCertificate())->json('serial');
    $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'other']);

    verifyCertificate($serial, 'other')->assertNotFound();
});

it('leads to the page that checks it, on the site\'s own address', function () {
    config(['lms.site.root_domain' => 'learn.test', 'lms.site.scheme' => 'https', 'custom_domains.enabled' => true]);
    $auth = earnCertificate();
    $serial = (string) earnedCertificate($auth)->json('serial');
    expect(earnedCertificate($auth)->json('verify_url'))->toBe("https://certs.learn.test/verify/{$serial}");

    $this->asAcademy($this->academy);
    DB::table('academy_domains')->insert([
        'academy_id' => $this->academy, 'host' => 'courses.karim.test', 'kind' => 'LMS', 'status' => 'LIVE', 'is_primary' => true,
    ]);
    Cache::flush();
    expect(earnedCertificate($auth)->json('verify_url'))->toBe("https://courses.karim.test/verify/{$serial}");
});

it('stops whoever tries serials one after another', function () {
    for ($i = 0; $i < 30; $i++) {
        verifyCertificate('C-AAAA-BBBB-CC'.str_pad((string) $i, 2, '0', STR_PAD_LEFT))->assertNotFound();
    }
    verifyCertificate('C-AAAA-BBBB-ZZZZ')->assertStatus(429);
});
