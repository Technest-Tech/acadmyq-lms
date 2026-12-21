<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Support\Lms\StorageSweep;
use App\Support\LmsMedia;
use App\Support\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Throwable;

/**
 * Clean up course-platform storage that nobody owns any more (docs/lms/14 R6, acceptance A09):
 * reservations whose upload link died, FAILED uploads that stored nothing, ladders left under a
 * failed video, sources left behind a finished one, and folders no row owns. The rules — what is
 * judged, after how long, and what is never touched — live in {@see StorageSweep}.
 *
 * IT DELETES STORED FILES, so by hand it is a preview unless told otherwise:
 *
 *   php artisan lms:storage-sweep                    list what would be removed; remove nothing
 *   php artisan lms:storage-sweep --academy=<uuid>   the same, for one client
 *   php artisan lms:storage-sweep --force            remove it
 *   php artisan lms:storage-sweep --unused           preview ALSO removing files nothing points at
 *   php artisan lms:storage-sweep --unused --force   … and remove those too. Never scheduled.
 *   php artisan lms:storage-sweep --nightly          what the schedule runs: removes only where
 *                                                    LMS_SWEEP_DELETE is on, otherwise the same preview
 *
 * The nightly run starts as a preview on purpose: a server deletes nothing from its bucket until
 * someone has read a dry run there and switched LMS_SWEEP_DELETE on.
 *
 * Add -v to list every file instead of the first few of each item.
 *
 * One run is bounded: it removes at most --limit items and starts no new academy after
 * --max-seconds; the next run carries on after the academy this one stopped at. Listings are read
 * a page at a time. Every removal is on the application log with its academy and key, and every
 * removed row is in that academy's audit log (`lms_media.swept`).
 */
final class SweepLmsStorage extends Command
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    /** Where the last bounded run stopped, so the next one starts with the academies it did not reach. */
    private const CURSOR = 'lms.storage_sweep.resume_after';

    protected $signature = 'lms:storage-sweep
        {--academy= : Limit to one academy id}
        {--force : Really remove. Without it nothing is removed, only listed}
        {--nightly : The scheduled run: removes only when LMS_SWEEP_DELETE is on, otherwise a preview}
        {--unused : Also remove stored files that no lesson, cover, book or article points at}
        {--limit=500 : The most items one run removes}
        {--max-seconds=600 : Start no new academy after this many seconds}';

    protected $description = 'Remove lapsed upload reservations and ownerless course media (a preview unless --force).';

    public function handle(StorageSweep $sweep): int
    {
        $force = (bool) $this->option('force')
            || ($this->option('nightly') && (bool) config('lms.media.sweep_delete'));
        $unused = (bool) $this->option('unused');
        $limit = max(1, (int) $this->option('limit'));
        $deadline = microtime(true) + max(1, (int) $this->option('max-seconds'));
        $only = $this->option('academy') ?: null;

        $this->line($force
            ? 'Removing lapsed reservations and ownerless course media.'
            : 'DRY RUN — nothing is removed. Run again with --force to remove what is marked "would remove".');
        $this->line(sprintf(
            'Nothing younger than %s h is judged. A file nothing points at is reported after %s days%s.',
            round(LmsMedia::sweepGraceSeconds() / 3600, 1),
            round(LmsMedia::sweepUnusedSeconds() / 86400, 1),
            $unused ? ' and is removed in this run (--unused)' : ' and left alone (add --unused to remove those)',
        ));

        [$academies, $known] = $this->academies($only);
        $resume = $force && $only === null;
        $cursor = $resume ? Cache::get(self::CURSOR) : null;
        if ($resume) {
            $academies = $this->startAfter($academies, $cursor);
        }

        $totals = ['removed' => 0, 'files' => 0, 'bytes' => 0, 'would' => 0, 'would_files' => 0, 'would_bytes' => 0, 'left' => 0, 'errors' => 0];
        $stopped = null;
        $lastDone = null;

        foreach ($academies as $academyId => $name) {
            if (microtime(true) >= $deadline) {
                $stopped = 'the time for one run is up (--max-seconds)';
                break;
            }

            try {
                $findings = $sweep->inspect($academyId);
            } catch (Throwable $e) {
                $totals['errors']++;
                $this->error("{$name} ({$academyId}): not judged — ".$e->getMessage());

                continue;
            }

            if ($findings !== []) {
                $this->newLine();
                $this->line("{$name} ({$academyId})");
            }

            foreach ($findings as $finding) {
                $wanted = in_array($finding['kind'], StorageSweep::AUTOMATIC, true)
                    || ($unused && $finding['kind'] === StorageSweep::UNUSED_ASSET);

                if (! $wanted) {
                    $totals['left']++;
                    $this->report('left alone', $finding);

                    continue;
                }
                if (! $force) {
                    $totals['would']++;
                    $totals['would_files'] += (int) $finding['files'];
                    $totals['would_bytes'] += (int) $finding['bytes'];
                    $this->report('would remove', $finding);

                    continue;
                }
                if ($totals['removed'] >= $limit) {
                    $stopped = "the limit of {$limit} items for one run was reached (--limit)";
                    break 2;
                }

                try {
                    $result = $sweep->remove($finding);
                } catch (Throwable $e) {
                    $result = ['removed' => false, 'files' => 0, 'bytes' => 0, 'failed' => 1, 'note' => $e->getMessage()];
                }
                $totals['files'] += $result['files'];
                $totals['bytes'] += $result['bytes'];
                if ($result['removed']) {
                    $totals['removed']++;
                    $this->report('removed', $finding);
                } else {
                    $result['failed'] > 0 ? $totals['errors']++ : $totals['left']++;
                    $this->report('left alone', ['note' => (string) $result['note']] + $finding);
                }
            }

            $lastDone = $academyId;
        }

        if ($only === null) {
            $this->strangers($known);
        }
        if ($resume) {
            // Stopped inside the first academy it reached: the cursor stays where it was, so the next
            // run begins with that same academy instead of going back to the top of the list.
            $stopped === null
                ? Cache::forget(self::CURSOR)
                : Cache::put(self::CURSOR, $lastDone ?? $cursor, now()->addDays(7));
        }

        $this->newLine();
        $this->line($force
            ? sprintf('Removed %d items (%d files, %s). Left alone: %d.', $totals['removed'], $totals['files'], $this->size($totals['bytes']), $totals['left'])
            : sprintf('Would remove %d items (%d files, %s). Left alone: %d.', $totals['would'], $totals['would_files'], $this->size($totals['would_bytes']), $totals['left']));
        if (! $force && $totals['would'] > $limit) {
            $this->line("One run removes at most {$limit} items (--limit); the rest waits for the next run.");
        }
        if ($stopped !== null) {
            $this->warn("Stopped early: {$stopped}. The next run carries on from here.");
        }
        if ($totals['errors'] > 0) {
            $this->error("{$totals['errors']} problems — see the lines above and the application log.");

            return self::FAILURE;
        }

        return self::SUCCESS;
    }

    /** @param  array<string,mixed>  $finding */
    private function report(string $verdict, array $finding): void
    {
        if ($finding['asset_id'] === null) {
            $this->line(sprintf('  %-13s %-20s %s  %s', $verdict, $finding['kind'], (string) ($finding['path'] ?? ''), $finding['note']));

            return;
        }

        $parts = array_filter([
            ($finding['row'] ?? false) ? 'the row' : null,
            (int) $finding['files'] > 0 ? "{$finding['files']} files, ".$this->size((int) $finding['bytes']) : null,
        ]);
        $this->line(sprintf('  %-13s %-20s asset %s  [%s]  %s', $verdict, $finding['kind'], $finding['asset_id'], implode(' + ', $parts) ?: 'nothing stored', $finding['note']));

        $keys = $this->output->isVerbose() && isset($finding['dir'])
            ? Storage::disk(LmsMedia::disk())->allFiles((string) $finding['dir'])
            : (array) $finding['sample'];
        foreach ($keys as $key) {
            $this->line("      {$key}");
        }
        if (count($keys) < (int) $finding['files']) {
            $this->line('      … and '.((int) $finding['files'] - count($keys)).' more (-v lists every file)');
        }
    }

    /**
     * A folder under `lms/` named for no client we have: a purged client's leftovers, or something
     * put there by hand. Not this command's to remove — said, so it is not a surprise later.
     *
     * @param  array<string, true>  $known
     */
    private function strangers(array $known): void
    {
        try {
            $entries = Storage::disk(LmsMedia::disk())->getDriver()->listContents('lms', false);
            foreach ($entries as $entry) {
                $name = strtolower(basename($entry->path()));
                if (! isset($known[$name])) {
                    $this->line(sprintf('  %-13s %-20s %s  no client has this id; left alone', 'left alone', StorageSweep::UNKNOWN_PATH, $entry->path()));
                }
            }
        } catch (Throwable $e) {
            $this->warn('Could not list the top of the media store: '.$e->getMessage());
        }
    }

    /**
     * The academies to judge (id => name, in a fixed order), and every academy id there is. A client
     * in the trash is known but not judged: nothing of a deleted client is touched while it can
     * still be restored.
     *
     * @return array{0: array<string, string>, 1: array<string, true>}
     */
    private function academies(?string $only): array
    {
        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            $rows = DB::table('academies')->orderBy('id')->get(['id', 'name', 'deleted_at']);
        } finally {
            TenantContext::clear();
        }

        $judge = [];
        $known = [];
        foreach ($rows as $row) {
            $id = strtolower((string) $row->id);
            $known[$id] = true;
            if ($row->deleted_at === null && ($only === null || strtolower($only) === $id)) {
                $judge[$id] = (string) $row->name;
            }
        }

        return [$judge, $known];
    }

    /**
     * Rotate the list so it begins after the academy the last bounded run finished with.
     *
     * @param  array<string, string>  $academies
     * @return array<string, string>
     */
    private function startAfter(array $academies, mixed $cursor): array
    {
        $ids = array_keys($academies);
        $at = is_string($cursor) ? array_search($cursor, $ids, true) : false;
        if ($at === false) {
            return $academies;
        }

        return array_slice($academies, $at + 1, null, true) + array_slice($academies, 0, $at + 1, true);
    }

    private function size(int $bytes): string
    {
        return match (true) {
            $bytes >= 1073741824 => round($bytes / 1073741824, 2).' GB',
            $bytes >= 1048576 => round($bytes / 1048576, 1).' MB',
            default => $bytes.' B',
        };
    }
}
