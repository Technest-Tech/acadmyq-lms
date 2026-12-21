<?php

declare(strict_types=1);

use App\Services\ModuleBilling;
use App\Support\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class);

/**
 * Renewal under real concurrency (docs/lms/v1 V1-07): the same confirmation arriving twice at the
 * same moment extends ONCE, and two different renewals of one module never overwrite each other.
 *
 * Two independent PostgreSQL connections, as in LmsCapacityConcurrencyTest: A renews and stays
 * uncommitted, B — which cannot see A's write — renews too. B must wait at the module's lock (shown
 * with a short lock_timeout so the test never hangs) and, once A commits, find A's renewal.
 * Fixtures are COMMITTED, so every test purges the academies it made.
 */
beforeEach(function () {
    $this->mainConnection = DB::getDefaultConnection();
    foreach (['rn_a', 'rn_b'] as $name) {
        config(["database.connections.$name" => config("database.connections.{$this->mainConnection}")]);
        DB::purge($name);
    }
    $this->renewalAcademies = [];

    /** One committed LMS client, paid YEARLY, ten days left. Returns [academy id, period end]. */
    $this->paidClient = function (): array {
        DB::setDefaultConnection('rn_a');
        $end = now()->addDays(10)->startOfMinute();
        $id = DB::transaction(function () use ($end): string {
            $typeId = (string) DB::table('academy_types')->value('id');
            $id = $this->createAcademy(typeId: $typeId, overrides: ['client_type' => 'LMS'], modules: []);
            $this->createModuleSubscription($id, 'LMS', [
                'billing_interval' => 'YEARLY',
                'current_period_start' => now()->subYear()->addDays(10)->toIso8601String(),
                'current_period_end' => $end->toIso8601String(),
            ]);

            return $id;
        });
        $this->renewalAcademies[] = $id;

        return [$id, $end];
    };

    /** Begin a Super Admin request on one connection, inside the client's context, and leave it open. */
    $this->openRequest = function (string $connection, string $academyId): void {
        DB::setDefaultConnection($connection);
        DB::beginTransaction();
        TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');
        DB::statement("set local lock_timeout = '300ms'");
    };

    $this->periodEnd = function (string $academyId): Carbon {
        DB::setDefaultConnection('rn_a');

        return DB::transaction(function () use ($academyId): Carbon {
            TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');

            return Carbon::parse(DB::table('module_subscriptions')->where('academy_id', $academyId)->where('module', 'LMS')->value('current_period_end'));
        });
    };

    $this->renewalCount = function (string $academyId): int {
        DB::setDefaultConnection('rn_a');

        return DB::transaction(function () use ($academyId): int {
            TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');

            return DB::table('module_subscription_renewals')->where('academy_id', $academyId)->count();
        });
    };
});

afterEach(function () {
    foreach (['rn_a', 'rn_b'] as $name) {
        while (DB::connection($name)->transactionLevel() > 0) {
            DB::connection($name)->rollBack();
        }
    }

    DB::setDefaultConnection('rn_a');
    foreach ($this->renewalAcademies as $academyId) {
        DB::transaction(function () use ($academyId): void {
            TenantContext::apply(userId: null, academyId: $academyId, role: 'SUPER_ADMIN');
            DB::selectOne('select app.purge_academy(?::uuid) as c', [$academyId]);
        });
    }

    DB::setDefaultConnection($this->mainConnection);
    DB::disconnect('rn_a');
    DB::disconnect('rn_b');
});

it('extends once when the same confirmation arrives twice at the same moment', function () {
    [$id, $end] = ($this->paidClient)();
    $billing = app(ModuleBilling::class);

    // A renews and has not committed.
    ($this->openRequest)('rn_a', $id);
    $first = $billing->renew($id, 'LMS', 'payment-77', null);
    expect($first['replayed'])->toBeFalse();

    // B, with the same reference, cannot see A's renewal yet: it is held at the lock, not let through.
    ($this->openRequest)('rn_b', $id);
    expect(DB::table('module_subscription_renewals')->count())->toBe(0);
    expect(fn () => $billing->renew($id, 'LMS', 'payment-77', null))->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    DB::connection('rn_a')->commit();

    // With A committed, B goes through the lock, finds A's renewal and answers with it.
    ($this->openRequest)('rn_b', $id);
    $again = $billing->renew($id, 'LMS', 'payment-77', null);
    DB::commit();

    expect($again['replayed'])->toBeTrue();
    expect((string) $again['renewal']->id)->toBe((string) $first['renewal']->id);
    expect(($this->renewalCount)($id))->toBe(1);
    expect(($this->periodEnd)($id)->equalTo($end->copy()->addYearsNoOverflow(1)))->toBeTrue();
});

it('waits for the module\'s lock before it reads the period it extends', function () {
    [$id, $end] = ($this->paidClient)();

    // A holds only the module's renewal lock and has written nothing: no row lock would hold B, so
    // B waiting here shows the lock is taken before the period end is read, not merely before writing.
    ($this->openRequest)('rn_a', $id);
    DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["module-renewal:{$id}:LMS"]);

    ($this->openRequest)('rn_b', $id);
    expect(fn () => app(ModuleBilling::class)->renew($id, 'LMS', 'payment-9', null))->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();
    DB::connection('rn_a')->rollBack();

    expect(($this->renewalCount)($id))->toBe(0);
    expect(($this->periodEnd)($id)->equalTo($end))->toBeTrue();
});

it('two different renewals at the same moment both count: the second starts where the first ended', function () {
    [$id, $end] = ($this->paidClient)();
    [$other] = ($this->paidClient)();
    $billing = app(ModuleBilling::class);

    ($this->openRequest)('rn_a', $id);
    $billing->renew($id, 'LMS', 'payment-1', null);

    // A second payment for the same client waits — reading the old end now would lose a year.
    ($this->openRequest)('rn_b', $id);
    expect(fn () => $billing->renew($id, 'LMS', 'payment-2', null))->toThrow(QueryException::class, 'lock timeout');
    DB::rollBack();

    // The lock is per client and module: another client renews freely meanwhile.
    ($this->openRequest)('rn_b', $other);
    expect($billing->renew($other, 'LMS', 'payment-1', null)['replayed'])->toBeFalse();
    DB::commit();

    DB::connection('rn_a')->commit();

    ($this->openRequest)('rn_b', $id);
    expect($billing->renew($id, 'LMS', 'payment-2', null)['replayed'])->toBeFalse();
    DB::commit();

    expect(($this->renewalCount)($id))->toBe(2);
    expect(($this->periodEnd)($id)->equalTo($end->copy()->addYearsNoOverflow(2)))->toBeTrue();
});
