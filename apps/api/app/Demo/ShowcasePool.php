<?php

declare(strict_types=1);

namespace App\Demo;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * The academies behind "explore the system": built ahead of time, handed to one visitor each.
 *
 * Living through a month of lessons and bills takes 10–35 seconds, more than a visitor waits and
 * close to what a web request may run. So no request ever builds: `showcase:keep` runs every minute,
 * keeps a few finished academies of each kind waiting, and removes the ones visitors are done with.
 * A visitor's click only claims one, which is a single UPDATE.
 *
 * A pool row is a `sales_leads` row marked {@see MARK} (the showcase database holds no real leads);
 * `last_contact_at` is the moment a visitor claimed it. Every entry point refuses to run anywhere but
 * the isolated showcase deployment.
 */
final class ShowcasePool
{
    public const MARK = 'SHOWCASE_POOL';

    public const DATABASE = 'academiq_showcase';

    private const NAMES = [
        DemoAcademies::QURAN => 'أكاديمية البيان',
        DemoAcademies::CENTRE => 'مركز التفوق',
    ];

    public function __construct(private readonly TrialAcademies $trials) {}

    /** Its own environment, its own database, and no way to send a real message. */
    public static function isolated(): bool
    {
        return app()->environment('showcase')
            && DB::connection()->getDatabaseName() === self::DATABASE
            && config('mail.default') === 'array';
    }

    // ── The visitor's side ───────────────────────────────────────────────────

    /** Give one finished academy to one visitor, or null when none is waiting. */
    public function claim(string $kind): ?object
    {
        $this->guard();

        // SKIP LOCKED: two visitors clicking together each take a different row.
        return $this->platform(fn () => DB::selectOne(
            "update sales_leads set last_contact_at = now()
              where id = (select id from sales_leads
                           where offer = ? and trial_kind = ? and trial_status = 'READY' and last_contact_at is null
                           order by updated_at desc limit 1 for update skip locked)
          returning *",
            [self::MARK, $kind],
        ));
    }

    /** The academy this visitor already opened, while it is still there. */
    public function claimed(string $leadId, string $kind): ?object
    {
        $this->guard();

        return $this->platform(fn () => DB::table('sales_leads')
            ->where('id', $leadId)->where('offer', self::MARK)->where('trial_kind', $kind)
            ->where('trial_status', 'READY')->whereNotNull('last_contact_at')
            ->where('last_contact_at', '>', $this->expiredBefore())
            ->first());
    }

    public function waiting(string $kind): int
    {
        $this->guard();

        return $this->platform(fn (): int => $this->unclaimed($kind)->count());
    }

    /** Nothing more may be built until some of the living ones expire. */
    public function full(): bool
    {
        $this->guard();

        return $this->platform(fn (): bool => $this->rows()->count() >= (int) config('showcase.max_live'));
    }

    // ── The keeper's side ────────────────────────────────────────────────────

    /**
     * One pass: forget what crashed, remove what expired, build what is missing, then retire
     * unclaimed ones that have gone stale, now that fresh ones stand in for them.
     * Two passes never run together; the second returns null.
     *
     * @param  callable(string): void|null  $say
     * @return array{built: int, removed: int, failed: int}|null
     */
    public function keep(?callable $say = null): ?array
    {
        $this->guard();
        $say ??= fn (string $line) => null;

        if (! DB::selectOne("select pg_try_advisory_lock(hashtext('showcase:keep')) as ok")->ok) {
            return null;
        }

        try {
            $done = ['built' => 0, 'removed' => 0, 'failed' => 0];

            // With the lock held, a BUILDING row can only be one whose build was killed half-way.
            $dead = $this->platform(fn () => $this->rows()->whereIn('trial_status', ['BUILDING', 'FAILED'])->pluck('id')->all());
            $expired = $this->platform(fn () => $this->rows()->whereNotNull('last_contact_at')
                ->where('last_contact_at', '<=', $this->expiredBefore())->pluck('id')->all());
            foreach ([...$dead, ...$expired] as $id) {
                $this->remove((string) $id);
                $done['removed']++;
            }

            // Never more than one full restock in a pass, whatever the counts say.
            $most = (int) config('showcase.ready') * count(TrialAcademies::KINDS);
            while ($done['built'] < $most && ($kind = $this->missing()) !== null && ! $this->full()) {
                $started = microtime(true);
                if (! $this->build($kind)) {
                    // The reason is in the log. Leave it to the next minute instead of looping on it.
                    $done['failed']++;
                    $say("A {$kind} academy could not be built.");
                    break;
                }
                $done['built']++;
                $say(sprintf('Built a %s academy in %.0fs.', $kind, microtime(true) - $started));
            }

            foreach (TrialAcademies::KINDS as $kind => $_) {
                if ($this->fresh($kind) < (int) config('showcase.ready')) {
                    continue;
                }
                foreach ($this->platform(fn () => $this->unclaimed($kind)->where('updated_at', '<', $this->freshSince())->pluck('id')->all()) as $id) {
                    // Claimed in the meantime: it is a visitor's now.
                    $taken = $this->platform(fn (): int => $this->rows()->where('id', $id)->whereNull('last_contact_at')
                        ->update(['last_contact_at' => $this->expiredBefore()]));
                    if ($taken === 1) {
                        $this->remove((string) $id);
                        $done['removed']++;
                    }
                }
            }

            return $done;
        } finally {
            DB::select("select pg_advisory_unlock(hashtext('showcase:keep'))");
        }
    }

    /** The kind furthest below its target, or null when both are stocked. */
    private function missing(): ?string
    {
        $short = [];
        foreach (TrialAcademies::KINDS as $kind => $_) {
            $have = $this->fresh($kind);
            if ($have < (int) config('showcase.ready')) {
                $short[$kind] = $have;
            }
        }
        asort($short);

        return array_key_first($short);
    }

    private function build(string $kind): bool
    {
        $id = (string) Str::uuid();
        $name = self::NAMES[$kind];

        $lead = $this->platform(function () use ($id, $kind, $name): object {
            DB::table('sales_leads')->insert([
                'id' => $id, 'name' => $name, 'academy_name' => $name, 'offer' => self::MARK,
                'kind' => $kind === DemoAcademies::QURAN ? 'QURAN' : 'COURSES', 'source' => 'WEBSITE',
            ]);

            return $this->trials->reserve($id, $kind, $name);
        });

        // As a website trial: the same five days and the same look a real sign-up gets.
        $this->trials->build($id, true);

        // The database's own clock: "how long ago was it built" is asked of this column, and a bare timestamp
        // from PHP would be read in the session's zone, hours off.
        return $this->platform(fn (): bool => $this->rows()->where('id', $lead->id)->where('trial_status', 'READY')
            ->update(['updated_at' => DB::raw('now()')]) === 1);
    }

    private function remove(string $leadId): void
    {
        $this->trials->purge($leadId, new AuthContext(Audit::SYSTEM_ACTOR_ID, null, 'SUPER_ADMIN', []));
        $this->platform(fn () => $this->rows()->where('id', $leadId)->delete());
    }

    // ── Queries ──────────────────────────────────────────────────────────────

    private function rows(): Builder
    {
        return DB::table('sales_leads')->where('offer', self::MARK);
    }

    private function unclaimed(string $kind): Builder
    {
        return $this->rows()->where('trial_kind', $kind)->where('trial_status', 'READY')->whereNull('last_contact_at');
    }

    /** Built recently enough that its today is the visitor's, and still waiting. */
    private function fresh(string $kind): int
    {
        return $this->platform(fn (): int => $this->unclaimed($kind)->where('updated_at', '>=', $this->freshSince())->count());
    }

    /** Start of the demo's own day, or a few hours ago, whichever is later. */
    private function freshSince(): string
    {
        $now = CarbonImmutable::now(DemoBuilder::TZ);

        return $now->startOfDay()->max($now->subHours((int) config('showcase.fresh_hours')))->toIso8601String();
    }

    private function expiredBefore(): string
    {
        return CarbonImmutable::now()->subHours((int) config('showcase.keep_hours'))->toIso8601String();
    }

    private function guard(): void
    {
        if (! self::isolated()) {
            throw new RuntimeException('The showcase pool runs only on the isolated showcase deployment.');
        }
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function platform(callable $fn): mixed
    {
        return Tenancy::withContext(new AuthContext(Audit::SYSTEM_ACTOR_ID, null, 'SUPER_ADMIN', []), $fn);
    }
}
