<?php

declare(strict_types=1);

use App\Demo\ShowcasePool;
use App\Demo\TrialAcademies;
use App\Http\Controllers\Public\ShowcaseController;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * "Explore the system": visitors are handed academies built before they came. Tested here: one
 * academy never goes to two visitors, the pool refills and cleans up after itself, and none of it
 * runs outside the showcase deployment.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->realDatabase = DB::connection()->getDatabaseName();
    config(['showcase.ready' => 1, 'showcase.max_live' => 10, 'showcase.keep_hours' => 12]);
});

afterEach(fn () => DB::connection()->setDatabaseName($this->realDatabase));

/** Answer as the showcase deployment would: its environment, its database name, its routes. */
function asShowcase(): void
{
    app()->detectEnvironment(fn () => 'showcase');
    DB::connection()->setDatabaseName(ShowcasePool::DATABASE); // the name only; the connection stays
    test()->withoutMiddleware(config('sanctum.middleware.validate_csrf_token')); // skipped by name only in "testing"
    Route::middleware('api')->prefix('api')->group(function () {
        Route::get('/public/showcase/{kind}', [ShowcaseController::class, 'show']);
        Route::post('/public/showcase', [ShowcaseController::class, 'open']);
    });
}

/** A pool row with no academy behind it: enough for everything but signing in. */
function poolRow(array $over = []): string
{
    test()->asSuperAdmin();
    $id = DB::table('sales_leads')->insertGetId($over + [
        'name' => 'x', 'offer' => ShowcasePool::MARK, 'kind' => 'QURAN', 'source' => 'WEBSITE',
        'trial_kind' => 'quran', 'trial_status' => 'READY', 'updated_at' => DB::raw('now()'),
    ]);
    test()->clearTenantContext();

    return (string) $id;
}

function poolIds(): array
{
    test()->asSuperAdmin();
    $ids = DB::table('sales_leads')->where('offer', ShowcasePool::MARK)->pluck('id')->all();
    test()->clearTenantContext();

    return $ids;
}

it('does nothing at all outside the showcase deployment', function () {
    poolRow();
    $this->artisan('showcase:keep')->assertFailed();
    expect(fn () => app(ShowcasePool::class)->claim('quran'))->toThrow(RuntimeException::class);
    $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertNotFound();
    expect(poolIds())->toHaveCount(1);
});

it('gives each academy to one visitor only, and only of the kind asked for', function () {
    asShowcase();
    $pool = app(ShowcasePool::class);
    $a = poolRow();
    $b = poolRow();
    poolRow(['trial_kind' => 'centre']);
    poolRow(['trial_status' => 'BUILDING']);
    poolRow(['offer' => 'a real lead']);

    $given = [$pool->claim('quran')?->id, $pool->claim('quran')?->id];
    expect($given)->toEqualCanonicalizing([$a, $b])
        ->and($pool->claim('quran'))->toBeNull()
        ->and($pool->waiting('quran'))->toBe(0)
        ->and($pool->waiting('centre'))->toBe(1);
});

it('asks the visitor to wait when none is left, and says so when the demo is full', function () {
    asShowcase();
    $this->withHeader('Origin', 'http://localhost:3000');
    $this->getJson('/api/public/showcase/quran')->assertOk()->assertExactJson(['ready' => false]);
    $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertStatus(202)->assertExactJson(['status' => 'preparing']);
    $this->postJson('/api/public/showcase', ['kind' => 'other'])->assertStatus(422);

    config(['showcase.max_live' => 1]);
    poolRow(['trial_kind' => 'centre']);
    $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertStatus(503);
});

it('removes what crashed and what expired, keeps what is in use, and builds nothing when full', function () {
    asShowcase();
    config(['showcase.max_live' => 2]);
    $inUse = poolRow(['last_contact_at' => DB::raw("now() - interval '11 hours'")]);
    poolRow(['last_contact_at' => DB::raw("now() - interval '13 hours'")]);
    poolRow(['trial_status' => 'BUILDING']);
    poolRow(['trial_status' => 'FAILED']);
    $waiting = poolRow(['trial_kind' => 'centre']);

    $done = app(ShowcasePool::class)->keep();
    expect($done)->toBe(['built' => 0, 'removed' => 3, 'failed' => 0])
        ->and(poolIds())->toEqualCanonicalizing([$inUse, $waiting]);
});

it('stocks both kinds once, retires a stale one, and signs a visitor in to their own academy', function () {
    asShowcase();
    $stale = poolRow(['updated_at' => DB::raw("now() - interval '4 hours'")]);
    $pool = app(ShowcasePool::class);

    expect($pool->keep())->toBe(['built' => 2, 'removed' => 1, 'failed' => 0])
        ->and(poolIds())->toHaveCount(2)->not->toContain($stale)
        // Nothing missing: the next minute's run changes nothing, whatever the hour.
        ->and($pool->keep())->toBe(['built' => 0, 'removed' => 0, 'failed' => 0]);

    $this->withHeader('Origin', 'http://localhost:3000');
    $first = $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertOk()->assertJsonPath('role', 'ACADEMY_OWNER')->json('academyId');
    $this->clearTenantContext();
    expect($pool->waiting('quran'))->toBe(0);

    // The same visitor again: the same academy, not another one.
    $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertOk()->assertJsonPath('academyId', $first);
    $this->clearTenantContext();

    // Another visitor finds none waiting, and is never let into the first one's.
    $this->flushSession();
    $this->postJson('/api/public/showcase', ['kind' => 'quran'])->assertStatus(202);
    $this->clearTenantContext();

    // The month a visitor lands in is not a loss.
    $this->enterAcademyAsSuperAdmin($first);
    $now = now(TrialAcademies::KINDS['quran']::TZ);
    $month = ['academy_id' => $first, 'period_year' => $now->year, 'period_month' => $now->month];
    $in = (int) DB::table('invoices')->where($month)->sum('amount_paid_minor');
    $out = (int) DB::table('payouts')->where($month)->sum('total_minor') + (int) DB::table('staff')->where('academy_id', $first)->sum('salary_minor');
    expect($in)->toBeGreaterThan($out);
});
