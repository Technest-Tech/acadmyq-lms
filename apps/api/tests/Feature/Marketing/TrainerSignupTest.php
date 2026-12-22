<?php

declare(strict_types=1);

use App\Demo\TrialAcademies;
use App\Demo\WebTrials;
use App\Jobs\BuildTrialAcademyJob;
use App\Jobs\ExpireAcademyTrialsJob;
use App\Services\ModuleBilling;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LmsSiteProfile;
use Carbon\Carbon;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * A trainer opens their own course platform from the public site (docs/lms/v1, V1-04): the same
 * trial door, asked for the courses product. What is tested is what that door may make (one empty
 * LMS workspace per proved email, and nothing a visitor typed into the request), that it never makes
 * two, that nothing which clears demo academies can reach it, and that the school-management trial
 * behind the same door is what it was.
 */
beforeEach(function () {
    config([
        'billing.web_trial' => true, 'billing.web_course_signup' => true,
        'app.frontend_url' => 'https://site.example.test',
        'mail.mailers.trial.host' => 'smtp.example.test', 'mail.mailers.trial.username' => 'test',
        'mail.mailers.trial.password' => 'test', 'mail.mailers.trial.from.address' => 'trial@example.test',
    ]);
    RateLimiter::for('self-trial', fn () => []);
    RateLimiter::for('self-trial-code', fn () => []);
    config(['billing.web_trial_codes_per_hour' => 100]);
    Queue::fake();
    $this->mails = [];
    Mail::shouldReceive('mailer')->with('trial')->andReturnSelf();
    Mail::shouldReceive('raw')->andReturnUsing(function (string $text) {
        $this->mails[] = $text;

        return new stdClass;
    });
});

function coursePost($test, string $step, array $body)
{
    return $test->postJson('/api/public/self-trial/'.$step, $body);
}

/** The code in the last message that carried one. */
function courseCode($test): string
{
    foreach (array_reverse($test->mails) as $mail) {
        if (preg_match('/^\d{6}$/m', $mail, $found)) {
            return $found[0];
        }
    }

    return '';
}

/** Ask for a code at `$step` and type it: the answer to `verify`. */
function courseProve($test, string $step, array $body)
{
    $nonce = coursePost($test, $step, $body)->assertOk()->json('nonce');

    return coursePost($test, 'verify', ['nonce' => $nonce, 'code' => courseCode($test)]);
}

function courseForm(array $overrides = []): array
{
    return array_merge([
        'intent' => 'courses', 'name' => 'Sara Trainer', 'phone' => '+201000000000',
        'email' => 'sara@example.com', 'academy' => 'Sara Courses', 'subdomain' => 'sara-courses',
        'password' => 'her-own-password', 'consent' => true, 'locale' => 'ar',
    ], $overrides);
}

/** Every academy on the platform that this email signs in to as its owner. */
function workspacesOf($test, string $email): array
{
    test()->asSuperAdmin();
    $ids = array_map(
        fn ($row) => (string) $row->academy_id,
        DB::select('select academy_id from app.auth_find_by_email(?) where academy_id is not null', [$email]),
    );
    test()->clearTenantContext();

    return $ids;
}

function courseLogin($test, string $email = 'sara@example.com', string $password = 'her-own-password')
{
    app()['auth']->forgetGuards();
    config(['sanctum.stateful' => ['localhost:3000']]);

    return $test->withHeader('Origin', 'http://localhost:3000')->postJson('/api/auth/login', compact('email', 'password'));
}

/** Sign the trainer out for real: a session left behind would answer for the next person in the test. */
function courseLogout($test): void
{
    $test->postJson('/api/auth/logout')->assertSuccessful();
    app()['auth']->forgetGuards();
    test()->clearTenantContext();
}

// ── what the door makes ──────────────────────────────────────────────────────
it('opens one empty course platform for a trainer who proved their email, with the course module and nothing else', function () {
    // Subdomain routing is on, as in production: the trainer's way in is still the platform's sign-in,
    // because `<address>/login` on a course platform's address is the learners' sign-in.
    config(['billing.trial_days' => 4, 'lms.trial.days' => 9, 'lms.site.root_domain' => 'sites.example.test']);
    $ticket = courseProve($this, 'start', courseForm())->assertOk()->assertJsonMissingPath('existing')->json('ticket');

    // Nothing is built on the queue: there is no demo to live through.
    Queue::assertNothingPushed();

    $ready = coursePost($this, 'progress', ['ticket' => $ticket])->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('user', 'sara@example.com')
        ->assertJsonPath('password', null)->assertJsonPath('url', 'https://site.example.test/login')->json();
    expect(abs(Carbon::parse($ready['expires'])->timestamp - now()->addDays(9)->timestamp))->toBeLessThan(5);

    [$id] = workspacesOf($this, 'sara@example.com');
    $this->enterAcademyAsSuperAdmin($id);
    $academy = DB::table('academies')->where('id', $id)->first();
    expect($academy->client_type)->toBe('LMS');
    expect($academy->status)->toBe('TRIAL');
    expect($academy->name)->toBe('Sara Courses');
    expect($academy->subdomain)->toBe('sara-courses');
    expect($academy->plan_id)->toBeNull();

    $subs = DB::table('module_subscriptions')->where('academy_id', $id)->get();
    expect($subs)->toHaveCount(1);
    expect($subs[0]->module)->toBe('LMS');
    expect($subs[0]->status)->toBe('ACTIVE');
    expect((bool) $subs[0]->is_trial)->toBeTrue();
    expect((int) $subs[0]->base_price_minor)->toBe(0);
    expect((int) $subs[0]->total_cost_minor)->toBe(0);
    expect($subs[0]->plan_id)->toBeNull();
    // Nothing but the trial's own caps: no feature switch, no price, no cap that outlives the trial.
    expect(json_decode((string) $subs[0]->overrides, true))->toBe(['trialLimits' => config('lms.trial.limits')]);

    $users = DB::table('users')->where('academy_id', $id)->get();
    expect($users)->toHaveCount(1);
    expect($users[0]->email)->toBe('sara@example.com');
    expect($users[0]->full_name)->toBe('Sara Trainer');
    expect($users[0]->email_verified_at)->not->toBeNull();
    expect(Hash::check('her-own-password', $users[0]->password))->toBeTrue();
    expect(DB::table('user_roles')->where('academy_id', $id)->pluck('role')->all())->toBe(['ACADEMY_OWNER']);

    $caps = Entitlement::resolve($id)['capabilities'];
    sort($caps);
    expect($caps)->toBe(['lms', 'lms.only']);

    // A real workspace, and an empty one: nothing of a sample school, nothing of a sample course.
    foreach (['students', 'guardians', 'teachers', 'sessions', 'invoices', 'courses', 'learners', 'report_field_definitions'] as $table) {
        expect(DB::table($table)->where('academy_id', $id)->count())->toBe(0, $table);
    }
    // The one thing it starts with is its site's colour, and nothing else of the site is written for it.
    $site = DB::table('lms_site_profiles')->where('academy_id', $id)->pluck('content');
    expect($site)->toHaveCount(1);
    expect(json_decode((string) $site[0], true))->toBe(['brand' => ['color' => LmsSiteProfile::SIGNUP_COLOR]]);
    $this->clearTenantContext();

    // The office sees who signed up, as a lead with no trial account to delete.
    $this->asSuperAdmin();
    expect(DB::table('sales_leads')->where('trial_academy_id', $id)->exists())->toBeFalse();
    expect(DB::table('sales_leads')->whereNotNull('web_trial_email')->exists())->toBeFalse();
    $lead = DB::table('sales_leads')->where('phone', '+201000000000')->sole();
    expect($lead->academy_name)->toBe('Sara Courses');
    expect($lead->trial_status)->toBeNull();
    $this->clearTenantContext();

    // The password never travels by mail, and the trainer signs in to the course workspace.
    expect(implode("\n", $this->mails))->not->toContain('her-own-password');
    expect(end($this->mails))->toContain('https://site.example.test/login')
        ->toContain('https://site.example.test/contact?intent=trial&product=courses')
        ->not->toContain('sara-courses.sites.example.test/login');
    courseLogin($this)->assertOk()->assertJsonPath('academyId', $id);
    expect($this->getJson('/api/auth/me')->assertOk()->json('capabilities'))->toContain('lms.only');
    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('stats.courses', 0)->assertJsonPath('stats.learners', 0)
        ->assertJsonPath('site.subdomain', 'sara-courses');
});

it('starts a course site opened from the public site in the approved indigo, as the trainer\'s own colour to change', function () {
    // A deep indigo, not the platform's emerald: a colour the site kit can put white text on.
    expect(LmsSiteProfile::SIGNUP_COLOR)->toMatch('/^#[0-9a-f]{6}$/')->not->toBe(LmsSiteProfile::DEFAULT_COLOR);

    courseProve($this, 'start', courseForm(['brand' => ['color' => '#ff0000'], 'color' => '#ff0000']))->assertOk();
    [$id] = workspacesOf($this, 'sara@example.com');

    // What a visitor's browser is told to paint the site with: the indigo, whatever the form carried.
    $public = $this->withHeaders(['X-Academy' => 'sara-courses'])->getJson('/api/learn/site')->assertOk()->json('site');
    expect($public['brand']['color'])->toBe(LmsSiteProfile::SIGNUP_COLOR);
    // Nothing else of the site was decided for the trainer: the rest is the template's own.
    $untouched = LmsSiteProfile::defaults(['name' => 'Sara Courses']);
    $untouched['brand']['color'] = LmsSiteProfile::SIGNUP_COLOR;
    expect($public)->toBe($untouched);

    // "My site" shows it as the saved colour, beside the platform default it replaced …
    courseLogin($this)->assertOk();
    $editor = $this->getJson('/api/courses/site')->assertOk()->json();
    expect($editor['content']['brand']['color'])->toBe(LmsSiteProfile::SIGNUP_COLOR);
    expect($editor['defaults']['brand']['color'])->toBe(LmsSiteProfile::DEFAULT_COLOR);

    // … and the trainer's own choice replaces it, in the one row the account has.
    $this->putJson('/api/courses/site', ['brand' => ['color' => '#BE123C']])->assertOk()
        ->assertJsonPath('content.brand.color', '#be123c');
    courseLogout($this);
    expect($this->withHeaders(['X-Academy' => 'sara-courses'])->getJson('/api/learn/site')->json('site.brand.color'))->toBe('#be123c');
    $this->enterAcademyAsSuperAdmin($id);
    expect(DB::table('lms_site_profiles')->where('academy_id', $id)->count())->toBe(1);
    $this->clearTenantContext();
});

it('leaves the colour of every other course site alone: one the office opens, or one with no colour saved, is still the platform emerald', function () {
    $office = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'office-made', 'name' => 'Office Made']);
    $this->clearTenantContext();

    expect($this->withHeaders(['X-Academy' => 'office-made'])->getJson('/api/learn/site')->assertOk()->json('site.brand.color'))
        ->toBe(LmsSiteProfile::DEFAULT_COLOR)->toBe('#12836a');
    $this->enterAcademyAsSuperAdmin($office);
    expect(DB::table('lms_site_profiles')->where('academy_id', $office)->exists())->toBeFalse();
    $this->clearTenantContext();
});

it('takes nothing about modules, prices, roles or the trial from what the visitor sends', function () {
    courseProve($this, 'start', courseForm([
        'client_type' => 'MANAGEMENT', 'module' => 'MANAGEMENT', 'kind' => 'quran',
        'modules' => [['module' => 'MANAGEMENT', 'price_minor' => 0], ['module' => 'WHATSAPP'], ['module' => 'VIDEO']],
        'capabilities' => ['invoicing', 'payroll', 'video.conferencing'], 'enable_features' => ['accounting'],
        'role' => 'SUPER_ADMIN', 'roles' => ['SUPER_ADMIN'], 'status' => 'ACTIVE', 'is_trial' => false,
        'trial_days' => 3650, 'plan_id' => (string) Str::uuid(), 'price_minor' => 1, 'default_currency' => 'USD',
        'billing_interval' => 'YEARLY', 'limits' => ['maxCourses' => 999999], 'academy_id' => (string) Str::uuid(),
        'trialLimits' => ['maxCourses' => 999999], 'trial_limits' => ['maxLearners' => 999999], 'overrides' => ['limits' => []],
    ]))->assertOk()->assertJsonStructure(['ticket']);

    [$id] = workspacesOf($this, 'sara@example.com');
    $this->enterAcademyAsSuperAdmin($id);
    $academy = DB::table('academies')->where('id', $id)->first();
    expect([$academy->client_type, $academy->status, trim($academy->default_currency)])->toBe(['LMS', 'TRIAL', 'EGP']);
    $sub = DB::table('module_subscriptions')->where('academy_id', $id)->sole();
    // The trial's caps and length are the platform's settings, whatever the visitor typed.
    expect([$sub->module, (bool) $sub->is_trial, $sub->plan_id, json_decode((string) $sub->overrides, true), $sub->billing_interval])
        ->toBe(['LMS', true, null, ['trialLimits' => config('lms.trial.limits')], config('billing.default_interval')]);
    expect(abs(Carbon::parse($sub->trial_end)->timestamp - now()->addDays((int) config('lms.trial.days'))->timestamp))->toBeLessThan(5);
    expect(DB::table('user_roles')->where('academy_id', $id)->pluck('role')->all())->toBe(['ACADEMY_OWNER']);
    $this->clearTenantContext();
    Queue::assertNothingPushed();
});

it('accepts the courses product by name only, and stays shut until it is switched on', function () {
    foreach (['management', 'video', 'LMS', '', null, ['courses']] as $intent) {
        coursePost($this, 'start', courseForm(['intent' => $intent]))->assertUnprocessable()->assertJsonValidationErrors('intent');
        coursePost($this, 'back', ['intent' => $intent, 'email' => 'sara@example.com'])->assertUnprocessable();
    }
    coursePost($this, 'start', courseForm(['website' => 'http://spam.example']))->assertUnprocessable();
    coursePost($this, 'start', courseForm(['consent' => false]))->assertUnprocessable();
    coursePost($this, 'start', courseForm(['password' => 'short']))->assertUnprocessable()->assertJsonValidationErrors('password');
    expect($this->mails)->toBe([]);
    $this->getJson('/api/public/self-trial?intent=courses')->assertExactJson(['enabled' => true]);

    config(['billing.web_course_signup' => false]);
    $this->getJson('/api/public/self-trial?intent=courses')->assertExactJson(['enabled' => false]);
    $this->getJson('/api/public/self-trial')->assertExactJson(['enabled' => true]);
    coursePost($this, 'start', courseForm())->assertNotFound();
    coursePost($this, 'back', ['intent' => 'courses', 'email' => 'sara@example.com'])->assertNotFound();
    expect($this->mails)->toBe([]);
    expect(workspacesOf($this, 'sara@example.com'))->toBe([]);
});

// ── the address ──────────────────────────────────────────────────────────────
it('refuses an address that is reserved, malformed or taken before any code goes out', function () {
    $this->createAcademy(overrides: ['subdomain' => 'coursesite']);
    $this->clearTenantContext();

    foreach (['admin', 'login', 'acadmyq', 'ab', 'has space', '-edge', 'edge-', 'under_score', 'xn--80ak6aa92e', 'try-abc123', 'try', 'demo', 'demo-quran', 'demo-centre', str_repeat('a', 64), ''] as $handle) {
        coursePost($this, 'start', courseForm(['subdomain' => $handle]))->assertUnprocessable()->assertJsonValidationErrors('subdomain');
    }
    coursePost($this, 'start', courseForm(['subdomain' => 'CourseSite']))
        ->assertUnprocessable()->assertJsonPath('errors.subdomain.0', 'taken');
    expect($this->mails)->toBe([]);
    expect(workspacesOf($this, 'sara@example.com'))->toBe([]);

    // Typed with capitals and spaces around it, it is the same address.
    courseProve($this, 'start', courseForm(['subdomain' => '  Sara-Courses ']))->assertOk()->assertJsonStructure(['ticket']);
    [$id] = workspacesOf($this, 'sara@example.com');
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('id', $id)->value('subdomain'))->toBe('sara-courses');
});

it('says the address was taken while the code was on its way, and opens nothing', function () {
    $nonce = coursePost($this, 'start', courseForm())->assertOk()->json('nonce');
    $other = $this->createAcademy(overrides: ['subdomain' => 'sara-courses']);
    $this->clearTenantContext();

    coursePost($this, 'verify', ['nonce' => $nonce, 'code' => courseCode($this)])->assertOk()->assertExactJson(['status' => 'ADDRESS_TAKEN']);
    expect(workspacesOf($this, 'sara@example.com'))->toBe([]);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('subdomain', 'sara-courses')->pluck('id')->all())->toBe([$other]);
    expect(DB::table('sales_leads')->count())->toBe(0);
    $this->clearTenantContext();

    // Another address, straight away: the wait between codes is for codes nobody typed.
    courseProve($this, 'start', courseForm(['subdomain' => 'sara-teaches']))->assertOk()->assertJsonStructure(['ticket']);
    expect(workspacesOf($this, 'sara@example.com'))->toHaveCount(1);
});

// ── one email, one account ───────────────────────────────────────────────────
it('sends an email that already has an account to sign in, and leaves that account alone', function () {
    $school = $this->createAcademy(overrides: ['name' => 'Existing School']);
    $this->makeUser($school, 'ACADEMY_OWNER', ['email' => 'owner@school.example']);
    $this->clearTenantContext();

    // Asking tells a stranger nothing: the code goes out either way.
    $answer = coursePost($this, 'start', courseForm(['email' => 'Owner@School.example']))->assertOk();
    expect(array_keys($answer->json()))->toBe(['nonce']);
    coursePost($this, 'verify', ['nonce' => $answer->json('nonce'), 'code' => courseCode($this)])
        ->assertOk()->assertExactJson(['status' => 'ACCOUNT_EXISTS']);

    expect(workspacesOf($this, 'owner@school.example'))->toBe([$school]);
    $this->enterAcademyAsSuperAdmin($school);
    expect(DB::table('academies')->where('id', $school)->value('client_type'))->toBe('MANAGEMENT');
    expect(DB::table('module_subscriptions')->where('academy_id', $school)->pluck('module')->all())->toBe(['MANAGEMENT']);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('subdomain', 'sara-courses')->exists())->toBeFalse();
    $this->clearTenantContext();

    // "Return to your account" finds no course platform on that email either.
    $this->travel(2)->minutes();
    courseProve($this, 'back', ['intent' => 'courses', 'email' => 'owner@school.example'])->assertExactJson(['status' => 'NONE']);
});

it('gives back the same course platform on a repeated request, a second sign-up and another device', function () {
    $nonce = coursePost($this, 'start', courseForm())->assertOk()->json('nonce');
    $code = courseCode($this);
    $first = coursePost($this, 'verify', compact('nonce', 'code'))->assertOk()->json('ticket');
    // The same request again: the code was spent, and nothing more is made.
    coursePost($this, 'verify', compact('nonce', 'code'))->assertUnprocessable();
    $mine = workspacesOf($this, 'sara@example.com');
    expect($mine)->toHaveCount(1);

    // The whole form again, under another name and address: the account they already have.
    $again = courseProve($this, 'start', courseForm(['academy' => 'Second Try', 'subdomain' => 'second-try', 'password' => 'another-password']))
        ->assertOk()->assertJsonPath('existing', true)->json('ticket');
    // From another device: only the email, proved again.
    $this->travel(2)->minutes();
    $back = courseProve($this, 'back', ['intent' => 'courses', 'email' => ' SARA@example.com '])
        ->assertOk()->assertJsonPath('existing', true)->json('ticket');

    $answers = array_map(fn ($ticket) => coursePost($this, 'progress', ['ticket' => $ticket])->assertOk()->json(), [$first, $again, $back]);
    expect($answers[1])->toBe($answers[0]);
    expect($answers[2])->toBe($answers[0]);
    expect($answers[0]['status'])->toBe('READY');

    expect(workspacesOf($this, 'sara@example.com'))->toBe($mine);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('client_type', 'LMS')->count())->toBe(1);
    expect(DB::table('academies')->where('subdomain', 'second-try')->exists())->toBeFalse();
    expect(DB::table('sales_leads')->count())->toBe(1);
    $this->clearTenantContext();
    // The first password still opens it: the second form changed nothing.
    courseLogin($this)->assertOk();

    // A ticket opens this account and no other; a stranger's email finds nothing.
    coursePost($this, 'progress', ['ticket' => str_repeat('x', 64)])->assertNotFound();
    courseProve($this, 'back', ['intent' => 'courses', 'email' => 'stranger@example.com'])->assertExactJson(['status' => 'NONE']);
});

it('leaves nothing half-made when opening the account fails part-way, and lets the trainer try again', function () {
    $nonce = coursePost($this, 'start', courseForm())->assertOk()->json('nonce');
    $code = courseCode($this);

    // The academy, its owner and their role are written by now; the subscription is where it breaks.
    $broken = true;
    DB::listen(function (QueryExecuted $query) use (&$broken) {
        if ($broken && str_starts_with($query->sql, 'insert into "module_subscriptions"')) {
            throw new RuntimeException('The database went away.');
        }
    });

    coursePost($this, 'verify', compact('nonce', 'code'))->assertStatus(503);
    expect(workspacesOf($this, 'sara@example.com'))->toBe([]);
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('subdomain', 'sara-courses')->exists())->toBeFalse();
    expect(DB::table('academies')->where('client_type', 'LMS')->count())->toBe(0);
    expect(DB::table('module_subscriptions')->where('module', 'LMS')->count())->toBe(0);
    expect(DB::table('sales_leads')->count())->toBe(0);
    $this->clearTenantContext();

    // The same code, once the fault has passed: one account, at the address they asked for.
    $broken = false;
    $ticket = coursePost($this, 'verify', compact('nonce', 'code'))->assertOk()->assertJsonMissingPath('existing')->json('ticket');
    coursePost($this, 'progress', ['ticket' => $ticket])->assertJsonPath('status', 'READY');
    expect(workspacesOf($this, 'sara@example.com'))->toHaveCount(1);
});

// ── a real account, not a demo ───────────────────────────────────────────────
it('keeps a trainer account out of reach of everything that clears demo academies', function () {
    courseProve($this, 'start', courseForm())->assertOk();
    [$id] = workspacesOf($this, 'sara@example.com');
    courseLogin($this)->assertOk();
    $courseId = $this->postJson('/api/courses', ['title' => 'Real course'])->assertCreated()->json('courseId');
    courseLogout($this);

    // No lead has it as a trial, so no builder may write on it and no purge is ever pointed at it.
    expect(fn () => TrialAcademies::assertReserved($id))->toThrow(InvalidArgumentException::class);

    // Even a lead row pointed at it by hand, looking exactly like a finished demo of that address
    // (a showcase pool row, say), is refused: the deleter behind the Sales page's "delete trial"
    // and behind `showcase:keep` only removes demos of the management system.
    $this->asSuperAdmin();
    $leadId = (string) Str::uuid();
    DB::table('sales_leads')->insert([
        'id' => $leadId, 'name' => 'x', 'offer' => 'SHOWCASE_POOL', 'kind' => 'COURSES', 'source' => 'WEBSITE',
        'trial_academy_id' => $id, 'trial_kind' => 'centre', 'trial_status' => 'READY', 'trial_name' => 'Sara Courses',
        'trial_subdomain' => 'sara-courses', 'trial_email' => 'sara@example.com', 'trial_password' => 'x',
        'last_contact_at' => now()->subDays(30),
    ]);
    $this->clearTenantContext();
    expect(fn () => app(TrialAcademies::class)->purge($leadId, new AuthContext(Audit::SYSTEM_ACTOR_ID, null, 'SUPER_ADMIN', [])))
        ->toThrow(ValidationException::class);
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->deleteJson("/api/admin/sales/leads/{$leadId}/trial")->assertUnprocessable();
    app()['auth']->forgetGuards();

    $this->enterAcademyAsSuperAdmin($id);
    expect(DB::table('academies')->where('id', $id)->value('subdomain'))->toBe('sara-courses');
    expect(DB::table('courses')->where('id', $courseId)->where('academy_id', $id)->exists())->toBeTrue();
    expect(DB::table('users')->where('academy_id', $id)->count())->toBe(1);
    $this->clearTenantContext();
});

it('ends the trial without removing anything, and an activation keeps the same academy, address, courses and learners', function () {
    config(['lms.trial.days' => 7]);
    courseProve($this, 'start', courseForm())->assertOk();
    [$id] = workspacesOf($this, 'sara@example.com');

    // During the trial: one published course, one learner registered on the course site.
    courseLogin($this)->assertOk();
    $courseId = $this->postJson('/api/courses', ['title' => 'Algebra'])->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'S1'])->json('sectionId');
    $this->postJson("/api/courses/{$courseId}/lessons", ['section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Intro', 'body' => 'hello'])->assertCreated();
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    courseLogout($this);
    $this->withHeaders(['X-Academy' => 'sara-courses'])->postJson('/api/learn/auth/register', [
        'full_name' => 'Lina', 'email' => 'lina@example.com', 'password' => 'password123',
    ])->assertCreated();
    $this->flushHeaders();
    $this->clearTenantContext();

    // The days run out. The module stops granting at once; the morning sweep closes the door.
    $this->travel(8)->days();
    $this->enterAcademyAsSuperAdmin($id);
    expect(Entitlement::resolve($id)['capabilities'])->toBe(['lms.only']);
    $this->clearTenantContext();
    app()->call([new ExpireAcademyTrialsJob, 'handle']);
    $this->clearTenantContext();
    // Refused, and told it is the plan that ran out (V1-07), not a suspension.
    courseLogin($this)->assertForbidden()->assertJsonPath('code', 'plan_lapsed');

    // Asking again, by either route, opens no second account and says the trial is over.
    foreach ([['start', courseForm(['subdomain' => 'fresh-start'])], ['back', ['intent' => 'courses', 'email' => 'sara@example.com']]] as [$step, $body]) {
        $ticket = courseProve($this, $step, $body)->assertOk()->assertJsonPath('existing', true)->json('ticket');
        coursePost($this, 'progress', ['ticket' => $ticket])->assertExactJson(['status' => 'EXPIRED']);
        $this->travel(2)->minutes();
    }
    expect(workspacesOf($this, 'sara@example.com'))->toBe([$id]);

    $this->enterAcademyAsSuperAdmin($id);
    expect(DB::table('academies')->where('id', $id)->value('status'))->toBe('SUSPENDED');
    expect(DB::table('module_subscriptions')->where('academy_id', $id)->pluck('status', 'module')->all())->toBe(['LMS' => 'PAUSED']);
    expect(DB::table('courses')->where('academy_id', $id)->where('status', 'PUBLISHED')->count())->toBe(1);
    expect(DB::table('learners')->where('academy_id', $id)->count())->toBe(1);
    $this->clearTenantContext();

    // The office sells a year through the routes it already has. No new academy is made for it.
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->putJson("/api/admin/clients/{$id}/modules/lms/subscription", ['billing_interval' => 'YEARLY', 'price_minor' => 123400])->assertOk();
    $paid = $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/activate")->assertOk()->json('subscription');
    app()['auth']->forgetGuards();
    $this->clearTenantContext();
    expect($paid['is_trial'])->toBeFalse();
    expect($paid['status'])->toBe('ACTIVE');
    // A year, as the office set it. To the day: the engine's own period dates are not this test's subject.
    expect(abs(Carbon::parse($paid['current_period_end'])->timestamp - now()->addYear()->timestamp))->toBeLessThan(86400);

    $this->enterAcademyAsSuperAdmin($id);
    $academy = DB::table('academies')->where('id', $id)->first();
    expect([$academy->status, $academy->client_type, $academy->subdomain, $academy->name])->toBe(['ACTIVE', 'LMS', 'sara-courses', 'Sara Courses']);
    expect(DB::table('module_subscriptions')->where('academy_id', $id)->where('status', '<>', 'ENDED')->pluck('module')->all())->toBe(['LMS']);
    expect(DB::table('courses')->where('id', $courseId)->where('status', 'PUBLISHED')->exists())->toBeTrue();
    expect(DB::table('learners')->where('academy_id', $id)->where('email', 'lina@example.com')->exists())->toBeTrue();
    $this->asSuperAdmin();
    expect(DB::table('academies')->where('client_type', 'LMS')->count())->toBe(1);
    $this->clearTenantContext();

    // Same login, same password; and the way back now leads to a paid account, with no end date.
    courseLogin($this)->assertOk()->assertJsonPath('academyId', $id);
    $this->getJson('/api/courses/dashboard')->assertOk()->assertJsonPath('stats.published_courses', 1)->assertJsonPath('stats.learners', 1);
    courseLogout($this);
    $ticket = courseProve($this, 'back', ['intent' => 'courses', 'email' => 'sara@example.com'])->assertOk()->json('ticket');
    coursePost($this, 'progress', ['ticket' => $ticket])->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('expires', null)->assertJsonPath('password', null);
    $this->travelBack();
});

// ── the trial's own length and caps (decided 22 December 2026) ───────────────

/** What the code enforces for this academy right now: [courses, learners, storage GB]. */
function courseCaps($test, string $id): array
{
    test()->enterAcademyAsSuperAdmin($id);
    $caps = array_map(fn (string $key) => Entitlement::limitFor($id, $key), ['maxCourses', 'maxLearners', 'maxStorageGb']);
    test()->clearTenantContext();

    return $caps;
}

it('gives a self-opened course platform its own trial length and caps, enforces them, lets the office raise one, and lifts them on activation', function () {
    config([
        'billing.trial_days' => 4,
        'lms.trial.days' => 7,
        'lms.trial.limits' => ['maxCourses' => 2, 'maxLearners' => 25, 'maxStorageGb' => 5],
    ]);
    $ticket = courseProve($this, 'start', courseForm())->assertOk()->json('ticket');
    $expires = coursePost($this, 'progress', ['ticket' => $ticket])->assertOk()->json('expires');
    // Seven days: the course platform's own number, not the school trial's four.
    expect(abs(Carbon::parse($expires)->timestamp - now()->addDays(7)->timestamp))->toBeLessThan(5);
    [$id] = workspacesOf($this, 'sara@example.com');

    expect(courseCaps($this, $id))->toBe([2, 25, 5]);

    // Enforced by the same rule as any cap (V1-01): the third course stays a draft.
    courseLogin($this)->assertOk();
    $publish = function (string $title) {
        $courseId = $this->postJson('/api/courses', ['title' => $title])->assertCreated()->json('courseId');
        $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'S1'])->json('sectionId');
        $this->postJson("/api/courses/{$courseId}/lessons", ['section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Intro', 'body' => 'hello'])->assertCreated();

        return $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED']);
    };
    $publish('One')->assertOk();
    $publish('Two')->assertOk();
    $publish('Three')->assertStatus(402)->assertJsonPath('code', 'course_limit_reached');
    // The trainer sees the same numbers the code enforces.
    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('plan.usage.courses.limit', 2)->assertJsonPath('plan.usage.learners.limit', 25);
    courseLogout($this);

    // The office raises one cap for this trainer: its number wins, the rest of the trial's caps stay.
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->postJson("/api/admin/lms/academies/{$id}/limits", ['limits' => ['maxCourses' => 10]])->assertOk();
    $this->clearTenantContext();
    expect(courseCaps($this, $id))->toBe([10, 25, 5]);
    // Clearing the office's number puts the trial's back; it does not uncap the trial.
    $this->postJson("/api/admin/lms/academies/{$id}/limits", ['limits' => null])->assertOk();
    $this->clearTenantContext();
    expect(courseCaps($this, $id))->toBe([2, 25, 5]);

    // A trial that ran out is still capped: pausing never uncaps.
    $this->travel(8)->days();
    app()->call([new ExpireAcademyTrialsJob, 'handle']);
    $this->clearTenantContext();
    expect(courseCaps($this, $id))->toBe([2, 25, 5]);

    // Paid: the trial's caps are not the plan's. They go with the trial, and nothing is left behind to forget.
    $this->postJson("/api/admin/clients/{$id}/modules/lms/subscription/activate")->assertOk();
    app()['auth']->forgetGuards();
    $this->clearTenantContext();
    expect(courseCaps($this, $id))->toBe([null, null, null]);
    $this->travelBack();
});

it('caps only the trial a trainer opened from the site: one the office opens has no caps, and a zero in the settings is a real cap', function () {
    // The office's own course-platform client, on trial through the module engine: no caps, as before.
    $this->asSuperAdmin();
    $office = $this->createAcademy(overrides: ['client_type' => 'LMS', 'status' => 'TRIAL']);
    $this->clearTenantContext();
    $this->enterAcademyAsSuperAdmin($office);
    app(ModuleBilling::class)->startTrial($office, 'LMS');
    $this->clearTenantContext();
    expect(courseCaps($this, $office))->toBe([null, null, null]);

    // A key the settings leave out is no cap; a zero is one.
    config(['lms.trial.limits' => ['maxCourses' => 0, 'maxStorageGb' => 1]]);
    courseProve($this, 'start', courseForm())->assertOk();
    [$id] = workspacesOf($this, 'sara@example.com');
    expect(courseCaps($this, $id))->toBe([0, null, 1]);
});

// ── the school-management trial behind the same door ─────────────────────────
it('still opens the school-management trial for a visitor who names no product', function (bool $coursesOpen) {
    config(['billing.web_course_signup' => $coursesOpen]);
    $this->getJson('/api/public/self-trial')->assertExactJson(['enabled' => true]);

    $form = ['name' => 'Sample Visitor', 'phone' => '+201000000000', 'email' => 'visitor@example.com', 'academy' => 'Example School', 'kind' => 'centre', 'consent' => true];
    // What the site's form sends today, product field and all, is not the courses intent.
    $answer = coursePost($this, 'start', $form + ['product' => 'ACADEMY_MANAGEMENT', 'subdomain' => 'ignored', 'password' => 'ignored-too'])->assertOk();
    expect(array_keys($answer->json()))->toBe(['nonce']);
    $ticket = coursePost($this, 'verify', ['nonce' => $answer->json('nonce'), 'code' => courseCode($this)])
        ->assertOk()->assertJsonMissingPath('existing')->json('ticket');

    Queue::assertPushed(BuildTrialAcademyJob::class, 1);
    coursePost($this, 'progress', ['ticket' => $ticket])->assertExactJson(['status' => 'BUILDING']);
    $lead = WebTrials::latest('visitor@example.com');
    expect([$lead->trial_kind, $lead->trial_status, $lead->kind, $lead->source])->toBe(['centre', 'BUILDING', 'COURSES', 'WEBSITE']);
    expect($lead->trial_subdomain)->toStartWith('try-');
    expect($lead->trial_email)->toBe('owner@'.$lead->trial_subdomain.'.demo');
    // No account is made in the request, and none under the visitor's own email.
    $this->asSuperAdmin();
    expect(DB::table('academies')->count())->toBe(0);
    $this->clearTenantContext();
    expect(workspacesOf($this, 'visitor@example.com'))->toBe([]);

    $this->travel(2)->minutes();
    courseProve($this, 'back', ['email' => 'visitor@example.com'])->assertOk()->assertJsonPath('existing', true);
})->with([true, false]);

it('keeps the two products apart for one email: a management trial is no course platform, and the reverse', function () {
    courseProve($this, 'start', ['name' => 'Sara Trainer', 'phone' => '+201000000000', 'email' => 'sara@example.com', 'academy' => 'A School', 'kind' => 'quran', 'consent' => true])->assertOk();
    Queue::assertPushed(BuildTrialAcademyJob::class, 1);

    // The courses door does not hand out the management trial …
    $this->travel(2)->minutes();
    courseProve($this, 'back', ['intent' => 'courses', 'email' => 'sara@example.com'])->assertExactJson(['status' => 'NONE']);
    // … and opening a course platform on that email leaves the trial as it is.
    $this->travel(2)->minutes();
    courseProve($this, 'start', courseForm())->assertOk()->assertJsonMissingPath('existing');
    expect(workspacesOf($this, 'sara@example.com'))->toHaveCount(1);
    $this->travel(2)->minutes();
    $ticket = courseProve($this, 'back', ['email' => 'sara@example.com'])->assertOk()->assertJsonPath('existing', true)->json('ticket');
    coursePost($this, 'progress', ['ticket' => $ticket])->assertExactJson(['status' => 'BUILDING']);
    Queue::assertPushed(BuildTrialAcademyJob::class, 1);
});

// ── A13: a school that also holds the course platform ────────────────────────
it('keeps a school its management features when its course platform is paused or removed', function () {
    $school = $this->createAcademy(modules: ['MANAGEMENT', 'LMS']);
    $this->enterAcademyAsSuperAdmin($school);
    $caps = Entitlement::resolve($school)['capabilities'];
    expect($caps)->toContain('invoicing')->toContain('payroll')->toContain('lms')->not->toContain('lms.only');

    app(ModuleBilling::class)->pause($school, 'LMS');
    $caps = Entitlement::resolve($school)['capabilities'];
    expect($caps)->toContain('invoicing')->toContain('payroll')->not->toContain('lms')->not->toContain('lms.only');
    expect(DB::table('academies')->where('id', $school)->value('status'))->toBe('ACTIVE');
    expect(DB::table('module_subscriptions')->where('academy_id', $school)->pluck('status', 'module')->all())
        ->toEqual(['MANAGEMENT' => 'ACTIVE', 'LMS' => 'PAUSED']);

    app(ModuleBilling::class)->end($school, 'LMS');
    $caps = Entitlement::resolve($school)['capabilities'];
    expect($caps)->toContain('invoicing')->not->toContain('lms');
    expect(DB::table('academies')->where('id', $school)->value('status'))->toBe('ACTIVE');
    expect(app(ModuleBilling::class)->current($school, 'MANAGEMENT')->status)->toBe('ACTIVE');
});
