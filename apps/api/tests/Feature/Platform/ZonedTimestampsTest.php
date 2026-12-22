<?php

declare(strict_types=1);

use App\Support\Database\ZonedPostgresConnection;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/*
| A date the application sends is stored as the instant it was, whatever zone the database session is
| in. Without its offset PostgreSQL read the digits on the session's clock: two hours early on a
| developer's machine (Cairo), one on the live server.
*/

beforeEach(function () {
    DB::beginTransaction();
    DB::statement('create temporary table zoned_probe (
        id serial primary key, label text, at timestamptz, plain timestamp, on_day date, at_time time,
        created_at timestamptz, updated_at timestamptz
    ) on commit drop');
});

// The session's zone was set inside the transaction, so it goes back with it.
afterEach(fn () => DB::rollBack());

dataset('session zones', ['UTC', 'Africa/Cairo', 'Etc/GMT-1', 'America/New_York', 'Asia/Kolkata']);

function zonedProbeZone(string $zone): void
{
    DB::statement("set time zone '{$zone}'");
}

it('is the connection the app uses', function () {
    expect(DB::connection())->toBeInstanceOf(ZonedPostgresConnection::class);
});

it('stores the instant that was meant, in any session zone', function (string $zone) {
    zonedProbeZone($zone);
    $at = Carbon::parse('2026-12-22 22:30:00', 'UTC');

    DB::table('zoned_probe')->insert(['label' => 'utc', 'at' => $at]);
    DB::table('zoned_probe')->insert(['label' => 'cairo', 'at' => $at->copy()->setTimezone('Africa/Cairo')]);
    DB::insert('insert into zoned_probe (label, at) values (?, ?)', ['raw', CarbonImmutable::parse($at)]);
    DB::table('zoned_probe')->insert(['label' => 'updated']);
    DB::table('zoned_probe')->where('label', 'updated')->update(['at' => $at]);

    $stored = DB::select('select label, extract(epoch from at)::bigint as epoch from zoned_probe');
    expect($stored)->toHaveCount(4);
    foreach ($stored as $row) {
        expect((int) $row->epoch)->toBe($at->getTimestamp(), "{$row->label} in {$zone}");
    }

    // Read back and compared, it is the same instant again.
    expect(Carbon::parse(DB::table('zoned_probe')->value('at'))->equalTo($at))->toBeTrue()
        ->and(DB::table('zoned_probe')->where('at', $at)->count())->toBe(4)
        ->and(DB::table('zoned_probe')->where('at', '>', $at->copy()->subMinute())->count())->toBe(4)
        ->and(DB::table('zoned_probe')->where('at', '>=', $at->copy()->addMinute())->count())->toBe(0)
        ->and(DB::table('zoned_probe')->whereBetween('at', [$at->copy()->subSecond(), $at->copy()->addSecond()])->count())->toBe(4);
})->with('session zones');

it('agrees with the clock of the database', function (string $zone) {
    zonedProbeZone($zone);
    DB::table('zoned_probe')->insert(['at' => now()->addMinutes(5)]);

    expect(DB::table('zoned_probe')->whereRaw("at between clock_timestamp() + interval '4 minutes' and clock_timestamp() + interval '6 minutes'")->count())->toBe(1);
})->with('session zones');

it('leaves a day, a time and a plain timestamp as the digits that were sent', function (string $zone) {
    zonedProbeZone($zone);
    // Late at night in Cairo: the day before in UTC. A day column keeps the day on the value's own clock.
    $night = Carbon::parse('2026-12-22 00:30:00', 'Africa/Cairo');
    DB::table('zoned_probe')->insert(['plain' => $night, 'on_day' => $night, 'at_time' => $night]);

    $row = DB::table('zoned_probe')->first();
    expect($row->plain)->toBe('2026-12-22 00:30:00')
        ->and($row->on_day)->toBe('2026-12-22')
        ->and($row->at_time)->toBe('00:30:00')
        ->and(DB::table('zoned_probe')->where('on_day', $night)->count())->toBe(1)
        ->and(DB::table('zoned_probe')->whereRaw('on_day = ?::date', [$night])->count())->toBe(1);
})->with('session zones');

it('is right for a model too, its own timestamps included', function (string $zone) {
    zonedProbeZone($zone);
    Carbon::setTestNow('2026-12-22 22:30:00');

    $model = new class extends Model
    {
        protected $table = 'zoned_probe';

        protected $guarded = [];

        protected $casts = ['at' => 'datetime', 'on_day' => 'date', 'plain' => 'datetime'];
    };
    $id = $model->newQuery()->create(['at' => now()->addHour(), 'on_day' => '2026-12-22', 'plain' => now()])->id;
    $fresh = $model->newQuery()->findOrFail($id);
    $epoch = DB::selectOne('select extract(epoch from at)::bigint as at, extract(epoch from created_at)::bigint as created from zoned_probe where id = ?', [$id]);

    expect((int) $epoch->at)->toBe(now()->addHour()->getTimestamp())
        ->and((int) $epoch->created)->toBe(now()->getTimestamp())
        ->and($fresh->at->equalTo(now()->addHour()))->toBeTrue()
        ->and($fresh->created_at->equalTo(now()))->toBeTrue()
        ->and($fresh->plain->toDateTimeString())->toBe('2026-12-22 22:30:00')
        ->and($fresh->on_day->toDateString())->toBe('2026-12-22')
        ->and($fresh->isDirty())->toBeFalse();
    Carbon::setTestNow();
})->with('session zones');
