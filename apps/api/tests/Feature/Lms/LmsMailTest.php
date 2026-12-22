<?php

declare(strict_types=1);

use App\Mail\LmsNotice;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * What a course site says by email (docs/lms/v1 — notifications).
 *
 * The properties worth a test: every step of a purchase reaches the right inbox with the facts a
 * person needs (the account to pay into, the reason of a rejection); it leaves in the trainer's
 * name; a plan warning goes once per period; and no email trouble ever fails what caused it.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Mail::fake();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS',
        'subdomain' => 'mailsite',
        'name' => 'Noor Academy',
        'default_currency' => 'EGP',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'trainer@mailsite.test']);

    Sanctum::actingAs($this->owner);
    $courseId = $this->postJson('/api/courses', ['title' => 'Chemistry 101', 'price_minor' => 75000])->assertCreated()->json('courseId');
    $sectionId = $this->postJson("/api/courses/{$courseId}/sections", ['title' => 'Unit 1'])->json('sectionId');
    $this->lessonId = $this->postJson("/api/courses/{$courseId}/lessons", [
        'section_id' => $sectionId, 'type' => 'TEXT', 'title' => 'Lesson', 'body' => 'Body',
    ])->assertCreated()->json('lessonId');
    $this->postJson("/api/courses/{$courseId}/publish", ['status' => 'PUBLISHED'])->assertOk();
    $this->slug = $this->getJson("/api/courses/{$courseId}")->json('course.slug');
    $this->putJson('/api/courses/payment-methods', [
        'methods' => [['type' => 'INSTAPAY', 'account_number' => 'noor@instapay', 'account_name' => 'Noor Ahmed', 'is_active' => true]],
    ])->assertOk();
    app()['auth']->forgetGuards();

    $this->learnerToken = $this->withHeaders(['X-Academy' => 'mailsite'])
        ->postJson('/api/learn/auth/register', [
            'full_name' => 'Mariam Ali', 'email' => 'mariam@example.com', 'password' => 'password123', 'phone' => '+201000000001',
        ])->assertCreated()->json('token');
});

function mailHeaders(?string $token = null): array
{
    return ['X-Academy' => 'mailsite'] + ($token === null ? [] : ['Authorization' => "Bearer {$token}"]);
}

/** The one message of this template sent to this address, or a failed expectation. */
function sentNotice(string $template, string $to): array
{
    $found = Mail::sent(LmsNotice::class, fn (LmsNotice $m) => $m->notice['template'] === $template && $m->hasTo($to));
    expect($found->count())->toBe(1, "expected exactly one {$template} to {$to}, got {$found->count()}");

    return $found->first()->notice;
}

function factsOf(array $notice): array
{
    return array_column($notice['facts'], 1, 0);
}

it('welcomes a new learner in the trainer\'s name', function () {
    $notice = sentNotice('welcome', 'mariam@example.com');

    expect($notice['site']['name'])->toBe('Noor Academy')
        ->and($notice['heading'])->toContain('Mariam Ali')
        ->and($notice['button']['url'])->toEndWith('/courses');

    $mail = new LmsNotice($notice);
    $mail->assertFrom((string) config('mail.from.address'), 'Noor Academy');
    $mail->assertSeeInHtml('Noor Academy');
    $mail->assertSeeInText('Mariam Ali');
});

it('tells the buyer where to send the money, and the trainer that an order came in', function () {
    $number = $this->withHeaders(mailHeaders($this->learnerToken))
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])->assertCreated()->json('order.order_number');

    $placed = sentNotice('order_placed', 'mariam@example.com');
    expect($placed['subject'])->toContain($number)
        ->and(array_values(factsOf($placed)))->toContain('noor@instapay')->toContain('Noor Ahmed')->toContain('750 ج.م.')
        ->and($placed['button']['url'])->toEndWith('/orders/'.$number);

    $toOwner = sentNotice('owner_order_placed', 'trainer@mailsite.test');
    expect($toOwner['lines'][0])->toContain('Mariam Ali')
        ->and($toOwner['button']['url'])->toEndWith('/lms/sales')
        ->and($toOwner['reply_to'])->toBeNull();
});

it('follows the order through receipt, rejection with its reason, and approval', function () {
    Storage::fake('local');
    $number = $this->withHeaders(mailHeaders($this->learnerToken))
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])->json('order.order_number');
    $this->withHeaders(mailHeaders($this->learnerToken))
        ->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('t.jpg')])->assertCreated();

    sentNotice('receipt_received', 'mariam@example.com');
    sentNotice('owner_receipt_uploaded', 'trainer@mailsite.test');

    Sanctum::actingAs($this->owner);
    $orderId = $this->getJson('/api/courses/orders')->json('rows.0.id');
    $this->postJson("/api/courses/orders/{$orderId}/reject", ['reason' => 'The amount does not match.'])->assertOk();
    app()['auth']->forgetGuards();

    $rejected = sentNotice('order_rejected', 'mariam@example.com');
    expect($rejected['note'])->toBe('The amount does not match.');
    (new LmsNotice($rejected))->assertSeeInHtml('The amount does not match.');

    $this->withHeaders(mailHeaders($this->learnerToken))
        ->post("/api/learn/orders/{$number}/receipt", ['receipt' => UploadedFile::fake()->image('fixed.jpg')])->assertCreated();
    Sanctum::actingAs($this->owner);
    $this->postJson("/api/courses/orders/{$orderId}/approve")->assertOk();

    $approved = sentNotice('order_approved', 'mariam@example.com');
    expect($approved['button']['url'])->toEndWith('/watch/'.$this->slug);

    // The last lesson done: the certificate is announced once, not on every later visit.
    app()['auth']->forgetGuards();
    foreach ([1, 2] as $visit) {
        $this->withHeaders(mailHeaders($this->learnerToken))
            ->postJson("/api/learn/lessons/{$this->lessonId}/progress", ['completed' => true])->assertOk();
    }
    $certificate = sentNotice('certificate', 'mariam@example.com');
    expect($certificate['button']['url'])->toEndWith('/certificate/'.$this->slug)
        ->and($certificate['facts'][0][1])->toStartWith('C-');

    Sanctum::actingAs($this->owner);
    $this->postJson("/api/courses/orders/{$orderId}/refund", ['reason' => 'Changed their mind'])->assertOk();
    sentNotice('order_refunded', 'mariam@example.com');
});

it('sends the reset link to the inbox, and nothing to a stranger', function () {
    $this->withHeaders(mailHeaders())->postJson('/api/learn/auth/forgot-password', ['email' => 'mariam@example.com'])->assertStatus(202);
    $this->withHeaders(mailHeaders())->postJson('/api/learn/auth/forgot-password', ['email' => 'nobody@example.com'])->assertStatus(202);

    $notice = sentNotice('password_reset', 'mariam@example.com');
    expect($notice['button']['url'])->toContain('/reset-password?token=')
        ->and($notice['lines'][0])->toContain('60');
    expect(Mail::sent(LmsNotice::class, fn (LmsNotice $m) => $m->notice['template'] === 'password_reset')->count())->toBe(1);
});

it('tells the trainer about a booking request once, not on a double tap', function () {
    Sanctum::actingAs($this->owner);
    $this->postJson('/api/courses/booking-forms', ['title' => 'Consultation', 'slug' => 'consult'])->assertCreated();
    app()['auth']->forgetGuards();

    $body = ['full_name' => 'Omar Khaled', 'phone' => '+20 100 123 4567'];
    $this->withHeaders(mailHeaders())->postJson('/api/learn/bookings/consult', $body)->assertCreated();
    $this->withHeaders(mailHeaders())->postJson('/api/learn/bookings/consult', $body)->assertOk();

    $notice = sentNotice('owner_booking', 'trainer@mailsite.test');
    expect($notice['subject'])->toContain('Omar Khaled')
        ->and($notice['button']['url'])->toEndWith('/lms/bookings');
});

it('writes to each owner in the language they use', function () {
    $this->makeUser($this->academy, 'ACADEMY_OWNER', ['email' => 'partner@mailsite.test', 'preferred_locale' => 'en']);

    $this->withHeaders(mailHeaders($this->learnerToken))
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])->assertCreated();

    expect(sentNotice('owner_order_placed', 'trainer@mailsite.test')['locale'])->toBe('ar');
    $en = sentNotice('owner_order_placed', 'partner@mailsite.test');
    expect($en['heading'])->toBe('You have a new order')
        ->and(array_values(factsOf($en)))->toContain('EGP 750');
});

it('sends nothing when course-site email is switched off, and the order still goes through', function () {
    config(['lms.mail.enabled' => false]);

    $this->withHeaders(mailHeaders($this->learnerToken))
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])->assertCreated();

    expect(Mail::sent(LmsNotice::class, fn (LmsNotice $m) => str_contains($m->notice['template'], 'order'))->count())->toBe(0);
});

it('never fails an order because the mail server is down', function () {
    Mail::swap(new class
    {
        public function mailer(): never
        {
            throw new RuntimeException('smtp is down');
        }
    });

    $this->withHeaders(mailHeaders($this->learnerToken))
        ->postJson("/api/learn/courses/{$this->slug}/orders", ['accept_terms' => true])
        ->assertCreated();

    $this->asAcademy($this->academy);
    expect(DB::table('course_orders')->count())->toBe(1);
});

it('warns a trainer once that the trial is ending, and stays quiet about an old ending', function () {
    $this->asAcademy($this->academy);
    DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'LMS')
        ->update(['is_trial' => true, 'trial_end' => DB::raw("now() + interval '2 days'")]);
    $this->clearTenantContext();

    $this->artisan('lms:plan-mail')->assertSuccessful();
    $this->artisan('lms:plan-mail')->assertSuccessful();

    $notice = sentNotice('owner_trial_ending', 'trainer@mailsite.test');
    expect($notice['subject'])->toContain('يومين')
        ->and($notice['button']['url'])->toEndWith('/lms/plan')
        ->and($notice['facts'])->toHaveCount(1);

    // A trial that ran out weeks ago is not news: the first run on a server writes to nobody about it.
    $this->asAcademy($this->academy);
    DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'LMS')
        ->update(['trial_end' => DB::raw("now() - interval '20 days'")]);
    $this->clearTenantContext();
    $this->artisan('lms:plan-mail')->assertSuccessful();
    expect(Mail::sent(LmsNotice::class, fn (LmsNotice $m) => $m->notice['template'] === 'owner_trial_ended')->count())->toBe(0);

    // One that ended yesterday is.
    $this->asAcademy($this->academy);
    DB::table('module_subscriptions')->where('academy_id', $this->academy)->where('module', 'LMS')
        ->update(['trial_end' => DB::raw("now() - interval '1 day'")]);
    $this->clearTenantContext();
    $this->artisan('lms:plan-mail')->assertSuccessful();
    sentNotice('owner_trial_ended', 'trainer@mailsite.test');
});
