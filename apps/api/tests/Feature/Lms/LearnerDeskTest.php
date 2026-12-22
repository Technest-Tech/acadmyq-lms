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
 * The office's list of learners (docs/lms/v1 V1-08): who has access to what, and how far they got.
 *
 *  - Progress is lessons finished out of the lessons there are now, in the courses the learner can
 *    open today: the count the certificate goes by. A lesson started is not a lesson finished, and a
 *    course taken away stops counting.
 *  - Every query names the academy.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'desk-a']);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
    Sanctum::actingAs($this->owner);

    /** A course with that many lessons; returns [course id, lesson ids]. */
    $this->course = function (string $title, int $lessons): array {
        $id = $this->postJson('/api/courses', ['title' => $title])->assertCreated()->json('courseId');
        $section = $this->postJson("/api/courses/{$id}/sections", ['title' => 'Unit 1'])->json('sectionId');
        for ($i = 1; $i <= $lessons; $i++) {
            $this->postJson("/api/courses/{$id}/lessons", [
                'section_id' => $section, 'type' => 'TEXT', 'title' => "Lesson {$i}", 'body' => 'Body',
            ])->assertCreated();
        }
        $this->asAcademy($this->academy);

        return [$id, DB::table('lessons')->where('academy_id', $this->academy)->where('course_id', $id)->orderBy('position')->pluck('id')->all()];
    };

    $this->learner = function (string $name): string {
        $this->asAcademy($this->academy);
        $id = (string) Str::uuid();
        DB::table('learners')->insert([
            'id' => $id, 'academy_id' => $this->academy, 'email' => Str::slug($name).'@example.com',
            'password' => 'not-a-real-hash', 'full_name' => $name, 'status' => 'ACTIVE',
        ]);

        return $id;
    };

    $this->enroll = function (string $learner, string $course, string $status = 'ACTIVE'): void {
        $this->asAcademy($this->academy);
        DB::table('enrollments')->insert([
            'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'learner_id' => $learner,
            'course_id' => $course, 'status' => $status, 'enrolled_at' => now(),
        ]);
    };

    $this->progress = function (string $learner, string $course, string $lesson, string $status = 'COMPLETED'): void {
        $this->asAcademy($this->academy);
        DB::table('lesson_progress')->insert([
            'academy_id' => $this->academy, 'learner_id' => $learner, 'course_id' => $course,
            'lesson_id' => $lesson, 'status' => $status,
        ]);
    };
});

it('counts the lessons finished in the courses a learner can open', function () {
    [$chemistry, $lessons] = ($this->course)('Chemistry', 4);
    [$physics, $other] = ($this->course)('Physics', 2);
    $mariam = ($this->learner)('Mariam Ali');
    ($this->learner)('Omar Hassan');
    ($this->enroll)($mariam, $chemistry);
    ($this->enroll)($mariam, $physics, 'REVOKED');
    ($this->progress)($mariam, $chemistry, $lessons[0]);
    ($this->progress)($mariam, $chemistry, $lessons[1], 'IN_PROGRESS');
    ($this->progress)($mariam, $physics, $other[0]);

    $rows = collect($this->getJson('/api/courses/learners')->assertOk()->json('learners'))->keyBy('full_name');
    expect($rows['Mariam Ali'])->toMatchArray(['enrollment_count' => 1, 'lessons_done' => 1, 'lessons_total' => 4])
        ->and($rows['Omar Hassan'])->toMatchArray(['enrollment_count' => 0, 'lessons_done' => 0, 'lessons_total' => 0]);

    $courses = collect($this->getJson("/api/courses/learners/{$mariam}")->assertOk()->json('enrollments'))->keyBy('title');
    expect($courses['Chemistry'])->toMatchArray(['status' => 'ACTIVE', 'lessons_done' => 1, 'lessons_total' => 4])
        ->and($courses['Physics'])->toMatchArray(['status' => 'REVOKED', 'lessons_done' => 1, 'lessons_total' => 2]);
});

it('names the academy in every query behind the list, one learner and a change to their access', function () {
    [$chemistry] = ($this->course)('Chemistry', 1);
    $mariam = ($this->learner)('Mariam Ali');
    ($this->enroll)($mariam, $chemistry);

    $unnamed = [];
    DB::listen(function (QueryExecuted $query) use (&$unnamed): void {
        if (preg_match('/\b(learners|enrollments|product_entitlements|lesson_progress)\b/', $query->sql) === 1
            && ! in_array($this->academy, $query->bindings, true)) {
            $unnamed[] = $query->sql;
        }
    });
    $this->getJson('/api/courses/learners')->assertOk();
    $this->getJson("/api/courses/learners/{$mariam}")->assertOk();
    $this->postJson("/api/courses/learners/{$mariam}/enrollment", ['course_id' => $chemistry, 'status' => 'REVOKED'])->assertOk();

    expect($unnamed)->toBe([]);
});

it('keeps the day a book was given when it is taken back and returned', function () {
    $mariam = ($this->learner)('Mariam Ali');
    $book = $this->postJson('/api/courses/products', ['title' => 'Workbook'])->assertCreated()->json('productId');
    $give = fn (string $status) => $this->postJson("/api/courses/learners/{$mariam}/product", ['product_id' => $book, 'status' => $status])->assertOk();
    $give('ACTIVE');
    $this->asAcademy($this->academy);
    DB::table('product_entitlements')->where('learner_id', $mariam)->update(['granted_at' => '2026-12-01T10:00:00+00:00']);

    $give('REVOKED');
    $give('ACTIVE');

    $held = $this->getJson("/api/courses/learners/{$mariam}")->assertOk()->json('products');
    expect($held)->toHaveCount(1)
        ->and($held[0])->toMatchArray(['title' => 'Workbook', 'status' => 'ACTIVE', 'granted_at' => '2026-12-01T10:00:00+00:00']);
});
