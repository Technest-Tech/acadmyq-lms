<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The office's side of access codes (docs/lms/v1 V1-08).
 *
 *  - The form asks for a day. A code given a last day works through that day on the academy's own
 *    clock; it used to stop as that day began.
 *  - Every query names the academy.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'subdomain' => 'codes-desk', 'timezone' => 'Africa/Cairo',
    ]);
    Sanctum::actingAs($this->makeUser($this->academy, 'ACADEMY_OWNER'));
    $this->course = $this->postJson('/api/courses', ['title' => 'Chemistry'])->assertCreated()->json('courseId');

    $this->issue = fn (array $extra = []): array => $this->postJson('/api/courses/codes/batch', [
        'course_ids' => [$this->course], 'count' => 1, ...$extra,
    ])->assertCreated()->json('codes.0');
    $this->expiry = fn (string $id): ?string => collect($this->getJson('/api/courses/codes')->assertOk()->json('codes'))
        ->firstWhere('id', $id)['expires_at'];
});

it('keeps a code working through the last day it was given, on the academy clock', function () {
    $code = ($this->issue)(['expires_at' => '2027-01-15']);
    expect(($this->expiry)($code['id']))->toBe('2027-01-15T21:59:59+00:00');

    $this->patchJson("/api/courses/codes/{$code['id']}", ['expires_at' => '2027-07-15'])->assertOk();
    // Summer time in Cairo.
    expect(($this->expiry)($code['id']))->toBe('2027-07-15T20:59:59+00:00');
});

it('takes a moment as it is, and no date as no end', function () {
    $exact = ($this->issue)(['expires_at' => '2027-01-15T08:30:00Z']);
    $open = ($this->issue)(['expires_at' => null]);

    expect(($this->expiry)($exact['id']))->toBe('2027-01-15T08:30:00+00:00')
        ->and(($this->expiry)($open['id']))->toBeNull();

    $this->patchJson("/api/courses/codes/{$exact['id']}", ['expires_at' => null])->assertOk();
    expect(($this->expiry)($exact['id']))->toBeNull();
});

it('names the academy in every query on codes', function () {
    $unnamed = [];
    DB::listen(function (QueryExecuted $query) use (&$unnamed): void {
        if (preg_match('/\b(access_codes|access_code_courses|courses)\b/', $query->sql) === 1
            && ! in_array($this->academy, $query->bindings, true)) {
            $unnamed[] = $query->sql;
        }
    });

    $code = ($this->issue)();
    $this->getJson('/api/courses/codes')->assertOk();
    $this->patchJson("/api/courses/codes/{$code['id']}", ['is_active' => false])->assertOk();
    $this->deleteJson("/api/courses/codes/{$code['id']}")->assertOk();

    expect($unnamed)->toBe([]);
});
