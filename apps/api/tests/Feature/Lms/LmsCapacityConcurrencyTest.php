<?php

declare(strict_types=1);

use App\Services\Lms\Capacity;
use App\Support\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class);

/**
 * LMS capacity under real concurrency (docs/lms/v1, V1-01 / A03).
 *
 * Two requests one after the other prove nothing about "count, then write": the second always sees
 * what the first committed. So these tests hold TWO independent PostgreSQL connections open at once.
 * Connection A takes a seat and stays uncommitted; connection B, which cannot see A's row yet, tries
 * to take the last seat too. B must be held at the academy's advisory lock (shown with a short
 * lock_timeout, so the test never hangs) and, once A commits, must be refused with the cap's 402.
 *
 * The fixtures are COMMITTED — a second connection cannot see inside RefreshDatabase's wrapping
 * transaction — so every test purges the academies it made in afterEach.
 */
beforeEach(function () {
    $this->mainConnection = DB::getDefaultConnection();
    foreach (['cap_a', 'cap_b'] as $name) {
        config(["database.connections.$name" => config("database.connections.{$this->mainConnection}")]);
        DB::purge($name);
    }
    $this->capacityAcademies = [];

    /** One committed LMS client capped at 1 published course and 1 active learner. */
    $this->capacityClient = function (): array {
        DB::setDefaultConnection('cap_a');

        $made = DB::transaction(function (): array {
            $typeId = (string) DB::table('academy_types')->value('id');
            $academyId = $this->createAcademy(typeId: $typeId, overrides: ['client_type' => 'LMS'], modules: []);
            $this->createModuleSubscription($academyId, 'LMS', [
                'plan_id' => DB::table('plans')->where('code', 'LMS_BASIC')->value('id'),
                'overrides' => json_encode(['limits' => ['maxCourses' => 1, 'maxLearners' => 1]]),
            ]);

            $this->asAcademy($academyId);
            $courses = [];
            foreach (['first', 'second'] as $slug) {
                $courseId = (string) Str::uuid();
                $sectionId = (string) Str::uuid();
                DB::table('courses')->insert([
                    'id' => $courseId, 'academy_id' => $academyId, 'title' => ucfirst($slug), 'slug' => $slug,
                ]);
                DB::table('course_sections')->insert([
                    'id' => $sectionId, 'academy_id' => $academyId, 'course_id' => $courseId, 'title' => 'S1',
                ]);
                DB::table('lessons')->insert([
                    'academy_id' => $academyId, 'course_id' => $courseId, 'section_id' => $sectionId,
                    'title' => 'Intro', 'type' => 'TEXT',
                ]);
                $courses[] = $courseId;
            }

            $blockedId = (string) Str::uuid();
            DB::table('learners')->insert([
                'id' => $blockedId, 'academy_id' => $academyId, 'email' => 'blocked@example.com',
                'password' => 'not-a-real-hash', 'full_name' => 'Blocked', 'status' => 'BLOCKED',
            ]);

            return ['academy' => $academyId, 'courses' => $courses, 'blocked' => $blockedId];
        });

        $this->capacityAcademies[] = $made['academy'];

        return $made;
    };

    /** Begin a tenant transaction on one connection and leave it open, as a request in flight. */
    $this->openRequest = function (string $connection, string $academyId, string $role = 'ACADEMY_OWNER'): void {
        DB::setDefaultConnection($connection);
        DB::beginTransaction();
        TenantContext::apply(userId: null, academyId: $academyId, role: $role);
        // A waiter gives up quickly instead of hanging the suite on a lock the test itself holds.
        DB::statement("set local lock_timeout = '300ms'");
    };

    /** Run $attempt on the open request and return the JSON `code` of the 402 it must end in. */
    $this->refusal = function (callable $attempt): string {
        try {
            $attempt();
        } catch (HttpResponseException $e) {
            expect($e->getResponse()->getStatusCode())->toBe(402);

            return (string) ($e->getResponse()->getData(true)['code'] ?? '');
        }

        throw new RuntimeException('The capacity check let the request through.');
    };
});

afterEach(function () {
    foreach (['cap_a', 'cap_b'] as $name) {
        while (DB::connection($name)->transactionLevel() > 0) {
            DB::connection($name)->rollBack();
        }
    }

    DB::setDefaultConnection('cap_a');
    foreach ($this->capacityAcademies as $academyId) {
        DB::transaction(function () use ($academyId): void {
            TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');
            DB::selectOne('select app.purge_academy(?::uuid) as c', [$academyId]);
        });
    }

    DB::setDefaultConnection($this->mainConnection);
    DB::disconnect('cap_a');
    DB::disconnect('cap_b');
});

it('holds a second publish at the lock until the first commits, then refuses it', function () {
    $client = ($this->capacityClient)();
    $other = ($this->capacityClient)();
    [$first, $second] = $client['courses'];

    // A publishes the academy's one allowed course and has not committed yet.
    ($this->openRequest)('cap_a', $client['academy']);
    Capacity::setCourseStatus($client['academy'], $first, 'PUBLISHED');

    // B cannot see A's publish — a bare "count, then write" would let this second one through.
    ($this->openRequest)('cap_b', $client['academy']);
    expect(DB::table('courses')->where('status', 'PUBLISHED')->count())->toBe(0);
    expect(fn () => Capacity::setCourseStatus($client['academy'], $second, 'PUBLISHED'))
        ->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    // The lock is per academy: another client publishes freely while A is still in flight.
    ($this->openRequest)('cap_b', $other['academy']);
    Capacity::setCourseStatus($other['academy'], $other['courses'][0], 'PUBLISHED');
    DB::commit();

    DB::connection('cap_a')->commit();

    // With A committed, B gets through the lock, counts A's course and is refused.
    ($this->openRequest)('cap_b', $client['academy']);
    expect(($this->refusal)(fn () => Capacity::setCourseStatus($client['academy'], $second, 'PUBLISHED')))
        ->toBe('course_limit_reached');
    DB::rollBack();

    ($this->openRequest)('cap_b', $client['academy']);
    expect(DB::table('courses')->where('status', 'PUBLISHED')->pluck('id')->all())->toBe([$first]);
    DB::rollBack();
});

it('holds a signup and an unblock at the lock while another signup is in flight', function () {
    $client = ($this->capacityClient)();
    $academy = $client['academy'];

    // A is a visitor registering for the last seat: seat checked, row written, not committed.
    ($this->openRequest)('cap_a', $academy, 'LEARNER');
    Capacity::beforeRegistration($academy);
    DB::table('learners')->insert([
        'academy_id' => $academy, 'email' => 'first@example.com',
        'password' => 'not-a-real-hash', 'full_name' => 'First', 'status' => 'ACTIVE',
    ]);

    // A second visitor, and the owner unblocking someone, both wait behind A.
    ($this->openRequest)('cap_b', $academy, 'LEARNER');
    expect(DB::table('learners')->where('status', 'ACTIVE')->count())->toBe(0);
    expect(fn () => Capacity::beforeRegistration($academy))->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    ($this->openRequest)('cap_b', $academy);
    expect(fn () => Capacity::setLearnerStatus($academy, $client['blocked'], 'ACTIVE'))
        ->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    DB::connection('cap_a')->commit();

    // The seat is taken for good now: both are refused, and nobody was activated on the side.
    ($this->openRequest)('cap_b', $academy, 'LEARNER');
    expect(($this->refusal)(fn () => Capacity::beforeRegistration($academy)))->toBe('learner_limit_reached');
    DB::rollBack();

    ($this->openRequest)('cap_b', $academy);
    expect(($this->refusal)(fn () => Capacity::setLearnerStatus($academy, $client['blocked'], 'ACTIVE')))
        ->toBe('learner_limit_reached');
    expect(DB::table('learners')->where('status', 'ACTIVE')->pluck('email')->all())->toBe(['first@example.com']);
    DB::rollBack();
});

it('holds a second registration at the lock before it looks for its own email', function () {
    $client = ($this->capacityClient)();
    $academy = $client['academy'];
    $taken = fn (): bool => DB::table('learners')->where('academy_id', $academy)
        ->whereRaw('lower(email) = lower(?)', ['same@example.com'])->exists();

    // A registers same@example.com: lock, duplicate check, seat check, row written, not committed.
    ($this->openRequest)('cap_a', $academy, 'LEARNER');
    Capacity::holdRegistrations($academy);
    expect($taken())->toBeFalse();
    Capacity::beforeRegistration($academy);
    DB::table('learners')->insert([
        'academy_id' => $academy, 'email' => 'same@example.com',
        'password' => 'not-a-real-hash', 'full_name' => 'First', 'status' => 'ACTIVE',
    ]);

    // B asks for the same email. Checked without the lock it would look free, and B would go on to
    // the insert; with the lock taken first, B waits before it reads anything.
    ($this->openRequest)('cap_b', $academy, 'LEARNER');
    expect($taken())->toBeFalse();
    expect(fn () => Capacity::holdRegistrations($academy))->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    DB::connection('cap_a')->commit();

    // Through the lock now, B finds the account and is told so; the seat count is never reached.
    ($this->openRequest)('cap_b', $academy, 'LEARNER');
    Capacity::holdRegistrations($academy);
    expect($taken())->toBeTrue();
    // And a different email, under the same lock, meets the cap as before.
    expect(($this->refusal)(fn () => Capacity::beforeRegistration($academy)))->toBe('learner_limit_reached');
    DB::rollBack();
});
