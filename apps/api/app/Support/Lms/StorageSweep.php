<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\LmsMedia;
use App\Support\Tenancy;
use Illuminate\Contracts\Filesystem\Filesystem;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use League\Flysystem\StorageAttributes;
use RuntimeException;
use Throwable;

/**
 * What `lms:storage-sweep` finds in one academy's media, and how each thing is removed
 * (docs/lms/14 R6, acceptance A09).
 *
 * An academy's uploads live under `lms/<academy>/<asset>/` — `source.<ext>` and, for a transcoded
 * video, `hls/…` — one folder per `media_assets` row. The sweep reads the rows and the folders and
 * names what does not belong:
 *
 *   expired_reservation  a PENDING row whose upload link died long ago (and any file that arrived
 *                        on it without ever being confirmed)                → the row and its files
 *   failed_upload        a FAILED row with nothing in storage, that nothing points at → the row
 *   stray_ladder         `hls/` files under a FAILED video: a final failure, or a run that lost its
 *                        hold, left them                                    → those files only
 *   leftover_source      the source of a READY video that plays from its ladder — its delete
 *                        failed — and only when the ladder's manifest is really there → that file
 *   orphan_files         a folder shaped like an asset's that no row owns   → its files
 *   unused_asset         a READY (or failed-with-source) file that no lesson, cover, book file or
 *                        article points at. REPORTED; removed only when the caller says so
 *   unknown_path         anything else under the prefix. REPORTED, never removed
 *
 * The rules that keep this from ever taking something a client uses:
 *
 *   • Nothing younger than {@see LmsMedia::sweepGraceSeconds()} is judged — not a row, not a file.
 *     A row's age is taken from the database's clock AND from the application's (both must agree it
 *     is old), so a session time zone can only make the sweep wait longer, never act sooner.
 *   • A row a lesson, a course / book / article cover, a book file or an article's body points at
 *     is never removed, whatever its state. Pointers are read from the typed columns, from every
 *     foreign key that references `media_assets`, and from the text columns that can carry a key.
 *   • A video being processed is not touched at all, and neither is the ladder of a READY one.
 *   • `study/` (homework files) shares the prefix and is another feature's: skipped unseen.
 *   • Every query names the academy as well as running in its tenant context, and the context is
 *     checked before any answer is trusted — "no row" from a context that did not apply would make
 *     every stored file look ownerless.
 *   • Removal re-reads the row under a lock and judges it again; the row goes before its files, so
 *     a failure in between leaves files without a row (found next time), never a row without files.
 */
final class StorageSweep
{
    public const EXPIRED_RESERVATION = 'expired_reservation';

    public const FAILED_UPLOAD = 'failed_upload';

    public const STRAY_LADDER = 'stray_ladder';

    public const LEFTOVER_SOURCE = 'leftover_source';

    public const ORPHAN_FILES = 'orphan_files';

    public const UNUSED_ASSET = 'unused_asset';

    public const UNKNOWN_PATH = 'unknown_path';

    /** What a run removes without being asked twice. `unused_asset` needs the caller's own yes. */
    public const AUTOMATIC = [
        self::EXPIRED_RESERVATION, self::FAILED_UPLOAD, self::STRAY_LADDER, self::LEFTOVER_SOURCE, self::ORPHAN_FILES,
    ];

    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    private const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

    /** Folders under an academy's prefix that belong to another feature (App\Support\StudyItems). */
    private const FOREIGN_FOLDERS = ['study'];

    /** How many file names a finding carries for the preview; the totals always cover every file. */
    private const SAMPLE = 10;

    /** Columns that hold a media asset's id outright. Foreign keys found in the catalog are added. */
    private const POINTER_COLUMNS = [
        ['lessons', 'media_asset_id'],
        ['digital_product_files', 'media_asset_id'],
    ];

    /**
     * Text that can carry an asset's storage key (`lms/<academy>/<asset>/…`, a cover) or its id (an
     * article's `data-media-id`). Any asset id found in one of these counts as pointed at.
     */
    private const TEXT_COLUMNS = [
        ['courses', 'cover_image_path'],
        ['courses', 'description'],
        ['digital_products', 'cover_image_path'],
        ['digital_products', 'description'],
        ['digital_product_files', 'external_url'],
        ['blog_posts', 'cover_image_path'],
        ['blog_posts', 'content_html'],
        ['lessons', 'body'],
        ['lessons', 'attachment_path'],
        ['lesson_attachments', 'file_path'],
        ['lms_site_profiles', 'content'],
        ['course_certificates', 'logo_url'],
    ];

    /**
     * Everything in one academy that does not belong, removable or not. Reads only.
     *
     * @return list<array<string,mixed>>
     */
    public function inspect(string $academyId): array
    {
        [$rows, $referenced] = $this->inTenant($academyId, fn (): array => [
            $this->rows($academyId),
            $this->referenced($academyId),
        ]);

        $findings = [];
        $folders = [];
        foreach ($this->entries("lms/{$academyId}", false) as $entry) {
            $name = basename($entry->path());
            if ($entry->isDir() && in_array($name, self::FOREIGN_FOLDERS, true)) {
                continue;
            }
            if ($entry->isDir() && preg_match('/^'.self::UUID.'$/i', $name) === 1) {
                $folders[strtolower($name)] = true;

                continue;
            }
            $findings[] = $this->finding(self::UNKNOWN_PATH, $academyId, null, [
                'path' => $entry->path(),
                'note' => 'not an upload folder; left alone',
            ]);
        }

        foreach ($rows as $row) {
            unset($folders[$row->id]);
            $finding = $this->judge($academyId, $row, isset($referenced[$row->id]));
            if ($finding !== null) {
                $findings[] = $finding;
            }
        }

        foreach (array_keys($folders) as $assetId) {
            $finding = $this->judgeOwnerless($academyId, (string) $assetId, isset($referenced[$assetId]));
            if ($finding !== null) {
                $findings[] = $finding;
            }
        }

        return $findings;
    }

    /**
     * Remove what one finding names — after judging it again, on the row as it stands now.
     *
     * @param  array<string,mixed>  $finding  one of {@see inspect()}'s
     * @return array{removed: bool, files: int, bytes: int, failed: int, note: ?string}
     */
    public function remove(array $finding): array
    {
        $kind = (string) $finding['kind'];
        $academyId = (string) $finding['academy_id'];
        $assetId = (string) ($finding['asset_id'] ?? '');
        if ($assetId === '' || $kind === self::UNKNOWN_PATH) {
            return $this->left('never removed');
        }

        $verdict = $this->inTenant($academyId, function () use ($kind, $academyId, $assetId): array {
            $row = $this->rows($academyId, $assetId, lock: true)[0] ?? null;
            $referenced = isset($this->referenced($academyId)[$assetId]);
            $again = $row === null
                ? $this->judgeOwnerless($academyId, $assetId, $referenced)
                : $this->judge($academyId, $row, $referenced);

            if ($again === null || $again['kind'] !== $kind) {
                return ['again' => null];
            }
            if (! $again['row']) {
                // Files under a row that stays: removed while its lock is held, so no retry can
                // start writing a new ladder into the folder in the middle of this.
                return ['again' => $again, 'done' => $this->deleteFiles($again)];
            }

            DB::table('media_assets')->where('academy_id', $academyId)->where('id', $assetId)->delete();
            Audit::log('lms_media.swept', 'media_asset', $assetId, $academyId, self::SYSTEM_USER_ID, 'SUPER_ADMIN',
                after: ['reason' => $kind, 'files' => $again['files'], 'bytes' => $again['bytes']],
                before: [
                    'kind' => $row->kind, 'status' => $row->status, 'size_bytes' => (int) $row->size_bytes,
                    'original_filename' => $row->original_filename, 'storage_key' => $row->storage_key,
                ]);

            return ['again' => $again];
        });

        $again = $verdict['again'];
        if ($again === null) {
            return $this->left('it changed since it was found');
        }
        if (isset($verdict['done'])) {
            return $verdict['done'];
        }

        // The row is gone and committed; whatever is still in its folder now belongs to nobody.
        Log::info('lms storage sweep: removed row', ['academy' => $academyId, 'asset' => $assetId, 'kind' => $kind]);

        return $this->deleteFiles($again);
    }

    // ── judging ──────────────────────────────────────────────────────────────

    /**
     * What, if anything, is wrong with one row and its folder. Null = leave it be.
     *
     * @return array<string,mixed>|null
     */
    private function judge(string $academyId, object $row, bool $referenced): ?array
    {
        $assetId = (string) $row->id;
        $folder = "lms/{$academyId}/{$assetId}";
        $status = (string) $row->status;

        if (in_array($status, LmsMedia::RESERVED_STATUSES, true)) {
            if (! $row->created_old || $referenced) {
                return null;
            }
            $scan = $this->scan($folder);

            // A file that only just landed: its confirm may be on the way.
            return $scan['young'] ? null : $this->finding(self::EXPIRED_RESERVATION, $academyId, $assetId, [
                'row' => true, 'dir' => $folder, 'part' => 'all',
                'files' => $scan['files'], 'bytes' => $scan['bytes'], 'sample' => $scan['sample'],
                'note' => 'reserved '.$this->size((int) $row->size_bytes).', never confirmed',
            ]);
        }

        if ($status === 'FAILED') {
            if (! $row->updated_old) {
                return null;
            }
            $scan = $this->scan($folder);
            if ($scan['young']) {
                return null; // a run that lost its hold may still be writing here
            }
            if ($scan['ladder_files'] > 0) {
                return $this->finding(self::STRAY_LADDER, $academyId, $assetId, [
                    'dir' => "{$folder}/hls", 'part' => 'all',
                    'files' => $scan['ladder_files'], 'bytes' => $scan['ladder_bytes'], 'sample' => $scan['ladder_sample'],
                    'note' => 'left by a failed transcode; the source is kept',
                ]);
            }
            if ($referenced) {
                return null; // a lesson still holds it: the trainer retries or replaces it there
            }
            if ($scan['files'] === 0) {
                return $this->finding(self::FAILED_UPLOAD, $academyId, $assetId, [
                    'row' => true, 'note' => 'failed, nothing stored',
                ]);
            }

            return ! $row->unused_old ? null : $this->finding(self::UNUSED_ASSET, $academyId, $assetId, [
                'row' => true, 'dir' => $folder, 'part' => 'all',
                'files' => $scan['files'], 'bytes' => $scan['bytes'], 'sample' => $scan['sample'],
                'note' => 'failed video, nothing points at it',
            ]);
        }

        if ($status !== 'READY' || ! $row->updated_old) {
            return null; // PROCESSING is never touched; a READY row that just settled is too fresh
        }

        $source = (string) ($row->storage_key ?? '');
        $manifest = (string) ($row->hls_manifest_key ?? '');
        if ($manifest !== '' && $source !== '' && $source !== $manifest && str_starts_with($source, "{$folder}/")) {
            $leftover = $this->leftoverSource($source, $manifest);
            if ($leftover !== null) {
                return $this->finding(self::LEFTOVER_SOURCE, $academyId, $assetId, [
                    'key' => $source, 'files' => 1, 'bytes' => $leftover, 'sample' => [$source],
                    'note' => 'the video plays from its ladder; this source should have gone',
                ]);
            }
        }

        if ($referenced || ! $row->unused_old) {
            return null;
        }
        $scan = $this->scan($folder);

        return $scan['young'] ? null : $this->finding(self::UNUSED_ASSET, $academyId, $assetId, [
            'row' => true, 'dir' => $folder, 'part' => 'all',
            'files' => $scan['files'], 'bytes' => $scan['bytes'], 'sample' => $scan['sample'],
            'note' => 'counts '.$this->size((int) $row->size_bytes).', nothing points at it',
        ]);
    }

    /**
     * A folder shaped like an asset's, with no row. Old files nobody points at are ownerless.
     *
     * @return array<string,mixed>|null
     */
    private function judgeOwnerless(string $academyId, string $assetId, bool $referenced): ?array
    {
        $folder = "lms/{$academyId}/{$assetId}";
        $scan = $this->scan($folder);
        if ($scan['files'] === 0 || $scan['young']) {
            return null;
        }
        if ($referenced) {
            return $this->finding(self::UNKNOWN_PATH, $academyId, null, [
                'path' => $folder, 'note' => 'no row owns it, yet something still points at it; left alone',
            ]);
        }

        return $this->finding(self::ORPHAN_FILES, $academyId, $assetId, [
            'dir' => $folder, 'part' => 'all',
            'files' => $scan['files'], 'bytes' => $scan['bytes'], 'sample' => $scan['sample'],
            'note' => 'no row owns this folder',
        ]);
    }

    /** Bytes of a READY video's leftover source — when it is there, old, and the ladder really exists. */
    private function leftoverSource(string $source, string $manifest): ?int
    {
        $disk = $this->disk();
        if (! $disk->exists($source) || ! $disk->exists($manifest)) {
            return null; // nothing left over — or no proven ladder, and then the source is the copy to keep
        }
        if ((int) $disk->lastModified($source) > $this->graceBefore()->getTimestamp()) {
            return null;
        }

        return (int) $disk->size($source);
    }

    // ── reading ──────────────────────────────────────────────────────────────

    /**
     * The academy's rows, each with its age already decided. `created_at` defaults to the
     * database's clock; `updated_at` is mostly written by the application as a naive timestamp the
     * session reads in its own zone. Each cutoff is therefore compared both ways and a row is "old"
     * only when both agree.
     *
     * @return list<object>
     */
    private function rows(string $academyId, ?string $assetId = null, bool $lock = false): array
    {
        $grace = $this->graceBefore();
        $unused = Carbon::now()->subSeconds(LmsMedia::sweepUnusedSeconds());
        $old = static fn (string $column): string => "({$column} <= ?::timestamptz and {$column} <= ?::timestamp)";
        $at = static fn (Carbon $t): array => [$t->toIso8601String(), $t->format('Y-m-d H:i:s')];

        return DB::table('media_assets')
            ->where('academy_id', $academyId)
            ->when($assetId !== null, fn ($q) => $q->where('id', $assetId))
            ->when($lock, fn ($q) => $q->lockForUpdate())
            ->select(['kind', 'status', 'storage_key', 'hls_manifest_key', 'original_filename'])
            ->selectRaw('lower(id::text) as id, coalesce(size_bytes, 0) as size_bytes')
            ->selectRaw($old('created_at').' as created_old', $at($grace))
            ->selectRaw($old('updated_at').' as updated_old', $at($grace))
            ->selectRaw('('.$old('created_at').' and '.$old('updated_at').') as unused_old', [...$at($unused), ...$at($unused)])
            ->orderBy('id')
            ->get()
            ->all();
    }

    /**
     * Every asset id something in this academy points at, as a set.
     *
     * @return array<string, true>
     */
    private function referenced(string $academyId): array
    {
        $ids = [];

        foreach ($this->pointerColumns() as [$table, $column]) {
            $found = DB::table($table)->where('academy_id', $academyId)->whereNotNull($column)->distinct()->pluck($column);
            foreach ($found as $id) {
                $ids[strtolower((string) $id)] = true;
            }
        }

        foreach (self::TEXT_COLUMNS as [$table, $column]) {
            $texts = DB::table($table)->where('academy_id', $academyId)
                ->whereRaw("{$column}::text ~* ?", [self::UUID])
                ->selectRaw("{$column}::text as value")
                ->pluck('value');
            foreach ($texts as $text) {
                preg_match_all('/'.self::UUID.'/i', (string) $text, $m);
                foreach ($m[0] as $id) {
                    $ids[strtolower($id)] = true;
                }
            }
        }

        return $ids;
    }

    /**
     * The known pointer columns plus every foreign key that references `media_assets` today — a
     * table added later is protected the day it gains its key, not the day someone remembers this.
     *
     * @return list<array{0: string, 1: string}>
     */
    private function pointerColumns(): array
    {
        $columns = self::POINTER_COLUMNS;
        $found = DB::select(<<<'SQL'
            select c.conrelid::regclass::text as tbl, a.attname::text as col
            from pg_constraint c
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
            where c.contype = 'f' and c.confrelid = 'media_assets'::regclass
        SQL);
        foreach ($found as $fk) {
            if (! in_array([$fk->tbl, $fk->col], $columns, true)) {
                $columns[] = [(string) $fk->tbl, (string) $fk->col];
            }
        }

        return $columns;
    }

    /**
     * One pass over a folder: how much is in it, split into the ladder (`hls/`) and the rest, and
     * whether anything in it is too fresh to judge. A file whose age the store will not tell is
     * treated as fresh.
     *
     * @return array{files: int, bytes: int, sample: list<string>, ladder_files: int, ladder_bytes: int, ladder_sample: list<string>, young: bool}
     */
    private function scan(string $folder): array
    {
        $out = ['files' => 0, 'bytes' => 0, 'sample' => [], 'ladder_files' => 0, 'ladder_bytes' => 0, 'ladder_sample' => [], 'young' => false];
        $freshAfter = $this->graceBefore()->getTimestamp();

        foreach ($this->entries($folder, true) as $entry) {
            if (! $entry->isFile()) {
                continue;
            }
            $bytes = (int) ($entry->fileSize() ?? 0);
            $modified = $entry->lastModified();
            if ($modified === null || $modified > $freshAfter) {
                $out['young'] = true;
            }
            $out['files']++;
            $out['bytes'] += $bytes;
            if (count($out['sample']) < self::SAMPLE) {
                $out['sample'][] = $entry->path();
            }
            if (str_starts_with($entry->path(), "{$folder}/hls/")) {
                $out['ladder_files']++;
                $out['ladder_bytes'] += $bytes;
                if (count($out['ladder_sample']) < self::SAMPLE) {
                    $out['ladder_sample'][] = $entry->path();
                }
            }
        }

        return $out;
    }

    /**
     * The store's own listing, paged by the adapter as it is read (an S3 prefix can hold millions
     * of objects — nothing here loads a listing whole).
     *
     * @return iterable<StorageAttributes>
     */
    private function entries(string $path, bool $deep): iterable
    {
        return Storage::disk(LmsMedia::disk())->getDriver()->listContents($path, $deep);
    }

    // ── removing ─────────────────────────────────────────────────────────────

    /**
     * Delete the files a finding names, one by one, each on the log with its academy and key.
     *
     * @param  array<string,mixed>  $finding
     * @return array{removed: bool, files: int, bytes: int, failed: int, note: ?string}
     */
    private function deleteFiles(array $finding): array
    {
        $disk = $this->disk();
        $done = ['removed' => true, 'files' => 0, 'bytes' => 0, 'failed' => 0, 'note' => null];
        $context = ['academy' => $finding['academy_id'], 'asset' => $finding['asset_id'], 'kind' => $finding['kind']];

        $delete = function (string $key, int $bytes) use ($disk, $context, &$done): void {
            try {
                $ok = $disk->delete($key) !== false;
            } catch (Throwable) {
                $ok = false;
            }
            if ($ok) {
                $done['files']++;
                $done['bytes'] += $bytes;
                Log::info('lms storage sweep: removed file', $context + ['key' => $key, 'bytes' => $bytes]);
            } else {
                $done['failed']++;
                Log::warning('lms storage sweep: could not remove file', $context + ['key' => $key]);
            }
        };

        if (isset($finding['key'])) {
            $delete((string) $finding['key'], (int) $finding['bytes']);
        } elseif (isset($finding['dir'])) {
            $dir = (string) $finding['dir'];
            // Read a page, then delete it: files are only ever removed behind the listing's cursor.
            $batch = [];
            foreach ($this->entries($dir, true) as $entry) {
                if ($entry->isFile()) {
                    $batch[] = [$entry->path(), (int) ($entry->fileSize() ?? 0)];
                }
                if (count($batch) >= 1000) {
                    array_map(fn (array $f) => $delete($f[0], $f[1]), $batch);
                    $batch = [];
                }
            }
            array_map(fn (array $f) => $delete($f[0], $f[1]), $batch);

            // A local disk keeps the emptied folder; an object store has none. Only when nothing
            // is left in it, so this can never take a file that was not listed and logged above.
            if ($done['failed'] === 0 && ! LmsMedia::presignEnabled() && $this->scan($dir)['files'] === 0) {
                $disk->deleteDirectory($dir);
            }
        }

        if ($done['failed'] > 0) {
            $done['removed'] = false;
            $done['note'] = "{$done['failed']} files could not be removed";
        }

        return $done;
    }

    // ── small things ─────────────────────────────────────────────────────────

    /**
     * @param  array<string,mixed>  $with
     * @return array<string,mixed>
     */
    private function finding(string $kind, string $academyId, ?string $assetId, array $with): array
    {
        return $with + [
            'kind' => $kind, 'academy_id' => $academyId, 'asset_id' => $assetId,
            'row' => false, 'files' => 0, 'bytes' => 0, 'sample' => [], 'note' => '',
        ];
    }

    /** @return array{removed: bool, files: int, bytes: int, failed: int, note: ?string} */
    private function left(string $why): array
    {
        return ['removed' => false, 'files' => 0, 'bytes' => 0, 'failed' => 0, 'note' => $why];
    }

    private function graceBefore(): Carbon
    {
        return Carbon::now()->subSeconds(LmsMedia::sweepGraceSeconds());
    }

    private function disk(): Filesystem
    {
        return Storage::disk(LmsMedia::disk());
    }

    private function size(int $bytes): string
    {
        return match (true) {
            $bytes >= 1073741824 => round($bytes / 1073741824, 2).' GB',
            $bytes >= 1048576 => round($bytes / 1048576, 1).' MB',
            default => $bytes.' B',
        };
    }

    /**
     * Run under the academy's tenant context, and prove the context took before trusting what is
     * read in it.
     *
     * @template T
     *
     * @param  callable():T  $fn
     * @return T
     */
    private function inTenant(string $academyId, callable $fn): mixed
    {
        return Tenancy::withContext(new AuthContext(self::SYSTEM_USER_ID, $academyId, 'SUPER_ADMIN', []), function () use ($academyId, $fn) {
            $current = DB::selectOne('select app.current_academy_id()::text as id')->id ?? null;
            if (strtolower((string) $current) !== strtolower($academyId)) {
                throw new RuntimeException("Tenant context did not apply for academy {$academyId}; nothing was judged.");
            }

            return $fn();
        });
    }
}
