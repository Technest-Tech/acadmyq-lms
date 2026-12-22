<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * What the pages under "more tools" read (quizzes, books, blog, booking requests) names the academy in
 * its own words. RLS stays the backstop; it is not the only thing standing between two clients.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'tools', 'default_currency' => 'EGP',
    ]);
    Sanctum::actingAs($this->makeUser($this->academy, 'ACADEMY_OWNER'));

    $this->course = $this->postJson('/api/courses', ['title' => 'Tajweed'])->assertCreated()->json('courseId');
    $this->quiz = $this->postJson("/api/courses/{$this->course}/quizzes", ['title' => 'Quiz'])
        ->assertCreated()->json('quizId');
    $this->putJson("/api/courses/{$this->course}/quizzes/{$this->quiz}", ['questions' => [
        ['prompt' => '2+2?', 'type' => 'SINGLE', 'options' => [
            ['text' => '4', 'is_correct' => true], ['text' => '5', 'is_correct' => false],
        ]],
    ]])->assertOk();
    $this->post = $this->postJson('/api/courses/posts', ['title' => 'First post'])->assertCreated()->json('postId');
    $this->book = $this->postJson('/api/courses/products', ['title' => 'Workbook'])->assertCreated()->json('productId');
    $form = $this->postJson('/api/courses/booking-forms', ['title' => 'Book a call'])->assertCreated()->json('form');
    $this->withHeaders(['X-Academy' => 'tools'])->postJson("/api/learn/bookings/{$form['slug']}", [
        'full_name' => 'Mona Adel', 'phone' => '01001234567',
    ])->assertSuccessful();
    $this->request = $this->getJson('/api/courses/bookings')->assertOk()->json('rows.0.id');
});

it('names the academy in every query', function (string $path) {
    $path = strtr($path, [
        '{course}' => $this->course, '{quiz}' => $this->quiz, '{post}' => $this->post,
        '{book}' => $this->book, '{request}' => $this->request,
    ]);
    $tables = 'quizzes|quiz_questions|quiz_options|quiz_attempts|quiz_answers|courses|blog_posts|booking_requests'
        .'|booking_forms|digital_products|digital_product_files|product_entitlements|lms_payment_methods|learners';
    $unnamed = [];
    $seen = 0;
    DB::listen(function (QueryExecuted $query) use (&$unnamed, &$seen, $tables): void {
        if (preg_match("/from \"?({$tables})\\b/", $query->sql) !== 1) {
            return;
        }
        $seen++;
        if (! str_contains($query->sql, 'academy_id') || ! in_array($this->academy, $query->bindings, true)) {
            $unnamed[] = $query->sql;
        }
    });

    $this->getJson($path)->assertOk();

    expect($seen)->toBeGreaterThan(0)->and($unnamed)->toBe([]);
})->with([
    'the quizzes' => '/api/courses/quizzes',
    'a quiz\'s results' => '/api/courses/quizzes/{quiz}/results',
    'the quiz builder' => '/api/courses/{course}/quizzes/{quiz}',
    'the posts' => '/api/courses/posts',
    'the blog counts' => '/api/courses/posts/summary',
    'one post' => '/api/courses/posts/{post}',
    'the booking requests' => '/api/courses/bookings',
    'the booking counts' => '/api/courses/bookings/summary',
    'one booking request' => '/api/courses/bookings/{request}',
    'the booking forms' => '/api/courses/booking-forms',
    'the books' => '/api/courses/products',
    'the book counts' => '/api/courses/products/summary',
    'one book' => '/api/courses/products/{book}',
]);

it('names the academy when it looks up an uploaded picture or file', function (string $verb, string $path, string $key, string $kind) {
    $asset = (string) Str::uuid();
    $this->asAcademy($this->academy);
    DB::table('media_assets')->insert([
        'id' => $asset, 'academy_id' => $this->academy, 'kind' => $kind,
        'storage_key' => "academies/{$this->academy}/{$asset}", 'status' => 'READY',
        'original_filename' => 'file.pdf', 'size_bytes' => 10,
    ]);
    $lookups = [];
    DB::listen(function (QueryExecuted $query) use (&$lookups, $asset): void {
        if (str_starts_with($query->sql, 'select') && str_contains($query->sql, 'from "media_assets" where')
            && in_array($asset, $query->bindings, true)) {
            $lookups[] = in_array($this->academy, $query->bindings, true);
        }
    });

    $this->json($verb, strtr($path, ['{post}' => $this->post, '{book}' => $this->book]), [
        $key => $asset, 'title' => 'With a file',
    ])->assertSuccessful();

    expect($lookups)->not->toBe([])->and($lookups)->not->toContain(false);
})->with([
    'a post\'s cover' => ['PATCH', '/api/courses/posts/{post}', 'cover_media_asset_id', 'IMAGE'],
    'a book\'s cover' => ['PATCH', '/api/courses/products/{book}', 'cover_media_asset_id', 'IMAGE'],
    'a book\'s file' => ['POST', '/api/courses/products/{book}/files', 'media_asset_id', 'DOCUMENT'],
]);
