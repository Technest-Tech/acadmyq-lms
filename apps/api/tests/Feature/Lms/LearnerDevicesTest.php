<?php

declare(strict_types=1);

use App\Services\Lms\LearnerDevices;
use App\Support\Lms\DeviceName;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * How many devices one learner stays signed in on, and their name over the video (docs/lms/v1 V1-10).
 *
 * What these cases defend: the new device is let in and the oldest goes; the learner on the old one
 * is told why and not just shown a form; a site that was there before has no limit until its owner
 * chooses one; and one academy's choice never touches another's learners.
 */
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Queue::fake();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'name' => 'Noor', 'client_type' => 'LMS', 'subdomain' => 'noor-devices', 'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
    $this->addLearner = function (string $academyId, string $email, ?string $phone = null): string {
        $id = (string) Str::uuid();
        $this->enterAcademyAsSuperAdmin($academyId);
        DB::table('learners')->insert(['id' => $id, 'academy_id' => $academyId, 'full_name' => 'Mona Adel', 'email' => $email,
            'phone' => $phone, 'password' => Hash::make('secret-pass'), 'status' => 'ACTIVE']);
        $this->clearTenantContext();

        return $id;
    };
    $this->learner = ($this->addLearner)($this->academy, 'mona@site.test', '+201001234567');

    /** A request from the learner site, from one device. */
    $this->site = function (?string $token = null, string $agent = WINDOWS, string $handle = 'noor-devices') {
        $this->app['auth']->forgetGuards();

        return $this->flushHeaders()->withHeaders(['X-Academy' => $handle, 'User-Agent' => $agent]
            + ($token === null ? [] : ['Authorization' => "Bearer {$token}"]));
    };
    $this->signIn = fn (string $agent = WINDOWS, ?string $key = null, string $email = 'mona@site.test', string $handle = 'noor-devices'): string => ($this->site)(null, $agent, $handle)->postJson('/api/learn/auth/login', ['email' => $email, 'password' => 'secret-pass'] + ($key === null ? [] : ['device_key' => $key]))
        ->assertOk()->json('token');
    $this->me = fn (string $token) => ($this->site)($token)->getJson('/api/learn/me');
    $this->staff = function (?object $as = null) {
        $this->app['auth']->forgetGuards();
        $this->flushHeaders();
        Sanctum::actingAs($as ?? $this->owner);

        return $this;
    };
    $this->limit = fn (?int $devices) => ($this->staff)()->putJson('/api/courses/watch-settings', ['max_devices' => $devices])->assertOk();
});

it('lets the new device in and signs the oldest out, which is told why', function () {
    $phone = ($this->signIn)(IPHONE);
    $laptop = ($this->signIn)();
    ($this->me)($phone)->assertOk();

    // A new course platform starts at two devices without anyone choosing it.
    $library = ($this->signIn)();

    ($this->me)($library)->assertOk();
    ($this->me)($laptop)->assertOk();
    ($this->me)($phone)->assertStatus(401)->assertJsonPath('code', 'signed_out_device_limit');

    // Signing in there again is all it takes, and then the laptop is the oldest.
    $phone = ($this->signIn)(IPHONE);
    ($this->me)($phone)->assertOk();
    ($this->me)($laptop)->assertStatus(401)->assertJsonPath('code', 'signed_out_device_limit');
    ($this->me)('999|not-a-token')->assertStatus(401)->assertJsonPath('code', 'sign_in_required');
});

it('counts one browser once, however often it signs in', function () {
    $laptop = ($this->signIn)(WINDOWS, 'laptop-0001');
    foreach (range(1, 4) as $_) {
        $phone = ($this->signIn)(IPHONE, 'phone-0001');
    }

    ($this->me)($laptop)->assertOk();
    ($this->me)($phone)->assertOk();

    // The key is the browser's own word: sent from everywhere, it only leaves one of them signed in.
    $elsewhere = ($this->signIn)(WINDOWS, 'phone-0001');
    ($this->me)($phone)->assertStatus(401);
    ($this->me)($elsewhere)->assertOk();
});

it('gives a place back on signing out', function () {
    $phone = ($this->signIn)(IPHONE);
    $laptop = ($this->signIn)();
    ($this->site)($laptop)->postJson('/api/learn/auth/logout')->assertOk();

    ($this->signIn)();
    ($this->me)($phone)->assertOk();
});

it('has no limit where the owner chose none, and applies a new one to those already signed in', function () {
    ($this->limit)(null)->assertJsonPath('max_devices', null);
    $tokens = array_map(fn () => ($this->signIn)(), range(1, 4));
    foreach ($tokens as $token) {
        ($this->me)($token)->assertOk();
    }
    ($this->staff)()->getJson('/api/courses/watch-settings')->assertOk()
        ->assertJsonPath('learners_over.1', 1)->assertJsonPath('learners_over.3', 1)->assertJsonPath('learners_over.4', 0);

    ($this->limit)(1)->assertJsonPath('max_devices', 1)->assertJsonPath('learners_over.1', 0);

    foreach (array_slice($tokens, 0, 3) as $token) {
        ($this->me)($token)->assertStatus(401)->assertJsonPath('code', 'signed_out_device_limit');
    }
    ($this->me)($tokens[3])->assertOk();
});

it('leaves a site that was there before the update without a limit', function () {
    $migration = require database_path('migrations/2026_12_22_001001_lms_watch_settings.php');
    $migration->down();
    $migration->up();

    ($this->staff)()->getJson('/api/courses/watch-settings')->assertOk()
        ->assertJsonPath('max_devices', null)->assertJsonPath('name_on_video', false);
    $first = ($this->signIn)();
    foreach (range(1, 3) as $_) {
        ($this->signIn)();
    }
    ($this->me)($first)->assertOk();
});

it('never limits the course site of a client that has no screen to change it on', function () {
    $school = $this->createAcademy(modules: ['MANAGEMENT', 'LMS'], overrides: ['name' => 'School', 'subdomain' => 'school-devices']);
    ($this->addLearner)($school, 'sami@school.test');

    $tokens = array_map(fn () => ($this->signIn)(WINDOWS, null, 'sami@school.test', 'school-devices'), range(1, 4));
    ($this->site)($tokens[0], WINDOWS, 'school-devices')->getJson('/api/learn/me')->assertOk();
});

it('shows the trainer a learner\'s devices and signs them all out', function () {
    $phone = ($this->signIn)(IPHONE);
    $laptop = ($this->signIn)();
    ($this->me)($laptop)->assertOk();

    $shown = ($this->staff)()->getJson("/api/courses/learners/{$this->learner}")->assertOk()
        ->assertJsonPath('max_devices', 2)->assertJsonCount(2, 'devices')->json('devices');
    expect(array_column($shown, 'name'))->toBe(['Windows, Chrome', 'iPhone, Safari'])
        ->and($shown[0]['last_used_at'])->not->toBeNull()
        ->and($shown[1]['last_used_at'])->toBeNull()
        ->and(array_keys($shown[0]))->toBe(['id', 'name', 'signed_in_at', 'last_used_at']);

    ($this->staff)()->postJson("/api/courses/learners/{$this->learner}/devices/reset")->assertOk()->assertJsonPath('signed_out', 2);

    ($this->me)($phone)->assertStatus(401)->assertJsonPath('code', 'signed_out_by_trainer');
    ($this->staff)()->getJson("/api/courses/learners/{$this->learner}")->assertJsonCount(0, 'devices');
    ($this->me)(($this->signIn)(IPHONE))->assertOk();

    $this->asAcademy($this->academy);
    expect(DB::table('audit_log')->where('action', 'learner.reset_devices')->where('entity_id', $this->learner)->count())->toBe(1);
});

it('keeps one academy\'s limit and devices away from another\'s', function () {
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['name' => 'Huda', 'client_type' => 'LMS', 'subdomain' => 'huda-devices']);
    $stranger = ($this->addLearner)($other, 'mona@site.test');
    $theirs = array_map(fn () => ($this->signIn)(WINDOWS, null, 'mona@site.test', 'huda-devices'), range(1, 2));

    ($this->limit)(1);
    ($this->staff)()->postJson("/api/courses/learners/{$stranger}/devices/reset")->assertNotFound();
    foreach ($theirs as $token) {
        ($this->site)($token, WINDOWS, 'huda-devices')->getJson('/api/learn/me')->assertOk();
    }

    // A signed-out token says why on its own site only.
    $old = ($this->signIn)();
    ($this->signIn)();
    ($this->site)($old, WINDOWS, 'huda-devices')->getJson('/api/learn/me')->assertStatus(401)->assertJsonPath('code', 'sign_in_required');
});

it('is the owner\'s to set, and refuses a number that makes no sense', function () {
    foreach ([0, 11, 'two'] as $wrong) {
        ($this->staff)()->putJson('/api/courses/watch-settings', ['max_devices' => $wrong])->assertStatus(422);
    }
    $helper = $this->makeUser($this->academy, 'SUPERVISOR');
    ($this->staff)($helper)->getJson('/api/courses/watch-settings')->assertForbidden();
    ($this->staff)($helper)->putJson('/api/courses/watch-settings', ['max_devices' => 1])->assertForbidden();
});

it('sends who is watching with the lesson only when the trainer turned the name on', function () {
    [$course, $quiet] = [(string) Str::uuid(), ($this->addLearner)($this->academy, 'quiet@site.test')];
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('courses')->insert(['id' => $course, 'academy_id' => $this->academy, 'title' => 'Photo', 'slug' => 'photo', 'status' => 'PUBLISHED', 'published_at' => now()]);
    foreach ([$this->learner, $quiet] as $id) {
        DB::table('enrollments')->insert(['id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'learner_id' => $id, 'course_id' => $course, 'status' => 'ACTIVE']);
    }
    $this->clearTenantContext();
    $watch = fn (string $email) => ($this->site)(($this->signIn)(WINDOWS, null, $email))->getJson('/api/learn/courses/photo/content')->assertOk();

    $watch('mona@site.test')->assertJsonPath('name_on_video', null);
    // One choice is saved without touching the other.
    ($this->staff)()->putJson('/api/courses/watch-settings', ['name_on_video' => true])->assertOk()
        ->assertJsonPath('name_on_video', true)->assertJsonPath('max_devices', 2);

    $watch('mona@site.test')->assertJsonPath('name_on_video', ['name' => 'Mona Adel', 'contact' => '+201001234567']);
    $watch('quiet@site.test')->assertJsonPath('name_on_video.contact', 'quiet@site.test');
});

it('names a device as a person would', function (string $agent, ?string $name) {
    expect(DeviceName::from($agent))->toBe($name);
})->with([
    [IPHONE, 'iPhone, Safari'],
    [WINDOWS, 'Windows, Chrome'],
    ['Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36', 'Android, Samsung Internet'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', 'Mac, Edge'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22G86 Instagram 400.0', 'iPhone, Instagram'],
    ['curl/8.7.1', null],
]);

it('forgets a signed-out device after a while', function () {
    $old = ($this->signIn)();
    ($this->signIn)();
    ($this->signIn)();
    DB::table('personal_access_tokens')->where('ended_because', LearnerDevices::OVER_LIMIT)->update(['expires_at' => now()->subDays(61)]);

    ($this->signIn)();
    ($this->me)($old)->assertStatus(401)->assertJsonPath('code', 'sign_in_required');
});
