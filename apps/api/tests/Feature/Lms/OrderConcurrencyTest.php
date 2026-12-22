<?php

declare(strict_types=1);

use App\Services\Lms\CourseOrders;
use App\Support\TenantContext;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class);

/**
 * Orders for the same learner and item under real concurrency (docs/lms/v1, review of 829cad4 §1).
 *
 * "Look for an order, then write one" is only safe when two requests cannot do it at the same
 * moment, and one request after another proves nothing about that. So, as in
 * LmsCapacityConcurrencyTest, these tests hold TWO PostgreSQL connections open: A acts and stays
 * uncommitted, and B — which cannot see A's rows yet — must be held at the pair's lock (shown with a
 * short lock_timeout, so the suite never hangs) and decide only once A has committed.
 *
 * Every case runs for a course and for a book: they share the service but not the unique index or
 * the access table.
 *
 * The fixtures are COMMITTED, so every test purges the academies it made in afterEach.
 */
beforeEach(function () {
    $this->mainConnection = DB::getDefaultConnection();
    foreach (['ord_a', 'ord_b'] as $name) {
        config(["database.connections.$name" => config("database.connections.{$this->mainConnection}")]);
        DB::purge($name);
    }
    $this->madeAcademies = [];
    $this->orders = app(CourseOrders::class);

    /** One committed shop: a priced course, a priced book, a learner. */
    $this->shop = function (): array {
        DB::setDefaultConnection('ord_a');

        $made = DB::transaction(function (): array {
            $typeId = (string) DB::table('academy_types')->value('id');
            $academyId = $this->createAcademy(typeId: $typeId, overrides: ['client_type' => 'LMS'], modules: []);
            $this->asAcademy($academyId);

            $course = ['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'title' => 'Chemistry', 'slug' => 'chemistry', 'price_minor' => 75000];
            DB::table('courses')->insert($course);
            $book = ['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'title' => 'Grammar', 'slug' => 'grammar', 'price_minor' => 25000];
            DB::table('digital_products')->insert($book);
            $learner = ['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'email' => 'buyer@example.com',
                'password' => 'not-a-real-hash', 'full_name' => 'Buyer', 'status' => 'ACTIVE'];
            DB::table('learners')->insert($learner);

            return [
                'academy' => $academyId,
                'COURSE' => (object) $course,
                'PRODUCT' => (object) $book,
                'learner' => (object) ($learner + ['phone' => null]),
            ];
        });

        $this->madeAcademies[] = $made['academy'];

        return $made;
    };

    /** Begin a tenant transaction on one connection and leave it open, as a request in flight. */
    $this->openRequest = function (string $connection, string $academyId): void {
        DB::setDefaultConnection($connection);
        DB::beginTransaction();
        TenantContext::apply(userId: null, academyId: $academyId, role: 'ACADEMY_OWNER');
        // A waiter gives up quickly instead of hanging the suite on a lock the test itself holds.
        DB::statement("set local lock_timeout = '300ms'");
    };

    /** A committed order written straight into the table, as a request that never took the lock. */
    $this->rawOrder = function (array $shop, string $type, string $status, string $number): string {
        $id = (string) Str::uuid();
        DB::connection('ord_a')->transaction(function () use ($shop, $type, $status, $number, $id): void {
            TenantContext::apply(userId: null, academyId: $shop['academy'], role: 'ACADEMY_OWNER', connection: 'ord_a');
            DB::connection('ord_a')->table('course_orders')->insert([
                'id' => $id,
                'academy_id' => $shop['academy'],
                'order_number' => $number,
                'learner_id' => $shop['learner']->id,
                'item_type' => $type,
                'course_id' => $type === 'COURSE' ? $shop['COURSE']->id : null,
                'product_id' => $type === 'PRODUCT' ? $shop['PRODUCT']->id : null,
                'price_minor' => $shop[$type]->price_minor,
                'currency' => 'EGP',
                'status' => $status,
                'confirmed_at' => $status === 'PAID' ? now() : null,
            ]);
        });

        return $id;
    };

    /** Run $attempt on B and prove it is held at the pair's lock, not somewhere further down. */
    $this->heldAtTheLock = function (callable $attempt, string $lock = 'pg_advisory_xact_lock'): void {
        try {
            $attempt();
        } catch (QueryException $e) {
            expect($e->getMessage())->toContain('lock timeout')
                ->and($e->getSql())->toContain($lock);
            DB::rollBack();

            return;
        }

        throw new RuntimeException('The second request did not wait for the first.');
    };

    /** Does the learner hold the item right now? Asked on the current open request. */
    $this->holds = function (array $shop, string $type): bool {
        return $type === 'COURSE'
            ? DB::table('enrollments')->where('learner_id', $shop['learner']->id)->where('status', 'ACTIVE')->exists()
            : DB::table('product_entitlements')->where('learner_id', $shop['learner']->id)->where('status', 'ACTIVE')->exists();
    };
});

afterEach(function () {
    foreach (['ord_a', 'ord_b'] as $name) {
        while (DB::connection($name)->transactionLevel() > 0) {
            DB::connection($name)->rollBack();
        }
    }

    DB::setDefaultConnection('ord_a');
    foreach ($this->madeAcademies as $academyId) {
        DB::transaction(function () use ($academyId): void {
            TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');
            DB::selectOne('select app.purge_academy(?::uuid) as c', [$academyId]);
        });
    }

    DB::setDefaultConnection($this->mainConnection);
    DB::disconnect('ord_a');
    DB::disconnect('ord_b');
});

it('holds a second place-order until the first commits, then hands back the same order', function (string $type) {
    $shop = ($this->shop)();
    $place = fn () => $this->orders->place($shop['academy'], $shop[$type], $shop['learner'], 'EGP', null, $type);

    // A places the order and has not committed yet.
    ($this->openRequest)('ord_a', $shop['academy']);
    $first = $place();

    // B cannot see A's order: a bare "look, then insert" would go on to mint a second one.
    ($this->openRequest)('ord_b', $shop['academy']);
    expect(DB::table('course_orders')->count())->toBe(0);
    ($this->heldAtTheLock)($place);

    DB::connection('ord_a')->commit();

    // With A committed, B is given A's order: one order, one number.
    ($this->openRequest)('ord_b', $shop['academy']);
    expect($place()->order_number)->toBe($first->order_number)
        ->and(DB::table('course_orders')->count())->toBe(1);
    DB::rollBack();
})->with(['COURSE', 'PRODUCT']);

it('answers with the other order when the unique index catches a duplicate it could not see', function (string $type) {
    $shop = ($this->shop)();

    // A request that never took the lock (a server still on the older code during a deploy) commits
    // its order after B has looked for one and before B writes its own.
    $raced = false;
    DB::listen(function (QueryExecuted $query) use (&$raced, $shop, $type): void {
        if ($raced || $query->connectionName !== 'ord_b' || ! str_contains($query->sql, 'next_course_order_number')) {
            return;
        }
        $raced = true;
        ($this->rawOrder)($shop, $type, 'AWAITING_PAYMENT', 'ORD-RACED');
    });

    ($this->openRequest)('ord_b', $shop['academy']);
    $order = $this->orders->place($shop['academy'], $shop[$type], $shop['learner'], 'EGP', null, $type);

    expect($raced)->toBeTrue()
        ->and($order->order_number)->toBe('ORD-RACED')
        // The request's transaction survived the violation and can go on to answer.
        ->and(DB::table('course_orders')->count())->toBe(1);
    DB::commit();

    ($this->openRequest)('ord_b', $shop['academy']);
    expect(DB::table('course_orders')->pluck('order_number')->all())->toBe(['ORD-RACED']);
    DB::rollBack();
})->with(['COURSE', 'PRODUCT']);

it('holds the approval of a second order until the first commits, then refuses it', function (string $type) {
    $shop = ($this->shop)();
    // Two orders for one purchase, as a database written before the fix can hold them.
    $one = ($this->rawOrder)($shop, $type, 'REJECTED', 'ORD-ONE');
    $two = ($this->rawOrder)($shop, $type, 'AWAITING_PAYMENT', 'ORD-TWO');
    $approve = fn (string $id) => $this->orders->approve($shop['academy'], $id, null, 'ACADEMY_OWNER');

    ($this->openRequest)('ord_a', $shop['academy']);
    $approve($one);

    // B cannot see that the first is paid: approving the second here would count the sale twice.
    ($this->openRequest)('ord_b', $shop['academy']);
    ($this->heldAtTheLock)(fn () => $approve($two));

    DB::connection('ord_a')->commit();

    ($this->openRequest)('ord_b', $shop['academy']);
    try {
        $approve($two);
        throw new RuntimeException('The second approval went through.');
    } catch (HttpResponseException $e) {
        expect($e->getResponse()->getStatusCode())->toBe(409)
            ->and($e->getResponse()->getData(true)['code'])->toBe('duplicate_paid_order');
    }
    expect(DB::table('course_orders')->orderBy('order_number')->pluck('status', 'order_number')->all())
        ->toBe(['ORD-ONE' => 'PAID', 'ORD-TWO' => 'AWAITING_PAYMENT'])
        ->and(($this->holds)($shop, $type))->toBeTrue();
    DB::rollBack();
})->with(['COURSE', 'PRODUCT']);

it('holds the refund of a second paid order until the first commits, so the last one takes access with it', function (string $type) {
    $shop = ($this->shop)();
    $one = ($this->rawOrder)($shop, $type, 'AWAITING_PAYMENT', 'ORD-ONE');

    ($this->openRequest)('ord_a', $shop['academy']);
    $this->orders->approve($shop['academy'], $one, null, 'ACADEMY_OWNER');
    DB::commit();
    // The second paid order beside it is what the older code allowed.
    $two = ($this->rawOrder)($shop, $type, 'PAID', 'ORD-TWO');
    $refund = fn (string $id) => $this->orders->refund($shop['academy'], $id, null, false, null, 'ACADEMY_OWNER');

    // A refunds the first: the second is still paid, so access stays.
    ($this->openRequest)('ord_a', $shop['academy']);
    $refund($one);
    expect(($this->holds)($shop, $type))->toBeTrue();

    // B still sees the first as paid: refunding the second here would leave access with no paid order.
    ($this->openRequest)('ord_b', $shop['academy']);
    ($this->heldAtTheLock)(fn () => $refund($two));

    DB::connection('ord_a')->commit();

    ($this->openRequest)('ord_b', $shop['academy']);
    $refund($two);
    expect(($this->holds)($shop, $type))->toBeFalse();
    DB::rollBack();
})->with(['COURSE', 'PRODUCT']);

it('gives the last use of a coupon to one of two learners who reach for it together', function () {
    $shop = ($this->shop)();
    $second = (object) ['id' => (string) Str::uuid(), 'email' => 'second@example.com', 'full_name' => 'Second', 'phone' => null];
    DB::connection('ord_a')->transaction(function () use ($shop, $second): void {
        TenantContext::apply(userId: null, academyId: $shop['academy'], role: 'ACADEMY_OWNER', connection: 'ord_a');
        DB::connection('ord_a')->table('learners')->insert(['id' => $second->id, 'academy_id' => $shop['academy'],
            'email' => $second->email, 'password' => 'not-a-real-hash', 'full_name' => $second->full_name, 'status' => 'ACTIVE']);
        DB::connection('ord_a')->table('course_coupons')->insert(['academy_id' => $shop['academy'], 'code' => 'LAST',
            'kind' => 'PERCENT', 'value' => 10, 'max_uses' => 1]);
    });
    $place = fn (object $learner) => $this->orders->place($shop['academy'], $shop['COURSE'], $learner, 'EGP', couponCode: 'last');

    // A takes the last use and has not committed yet.
    ($this->openRequest)('ord_a', $shop['academy']);
    expect((int) $place($shop['learner'])->price_minor)->toBe(67500);

    // B cannot see A's order: counting the uses now would find one left. It waits at the coupon.
    ($this->openRequest)('ord_b', $shop['academy']);
    expect(DB::table('course_orders')->count())->toBe(0);
    ($this->heldAtTheLock)(fn () => $place($second), 'from "course_coupons"');

    DB::connection('ord_a')->commit();

    ($this->openRequest)('ord_b', $shop['academy']);
    try {
        $place($second);
        throw new RuntimeException('The coupon was used twice.');
    } catch (HttpResponseException $e) {
        expect($e->getResponse()->getData(true)['code'])->toBe('coupon_used_up');
    }
    expect(DB::table('course_orders')->count())->toBe(1);
    DB::rollBack();
});
