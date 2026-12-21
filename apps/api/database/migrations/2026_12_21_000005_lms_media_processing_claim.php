<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Which run is transcoding a video, and since when (docs/lms/14 R5).
 *
 * A queued job can be delivered more than once: a worker dies and the queue hands the job out again,
 * a deploy restarts the worker, a confirm is repeated. `status = 'PROCESSING'` alone cannot tell a
 * second delivery that another worker is still on the same video, so two could transcode it side by
 * side and both write the result.
 *
 *   • `processing_token`       the run holding the asset ("<dispatch>:<run>"), NULL when nobody is.
 *   • `processing_claimed_at`  when that run took it. A hold older than the job's own time limit
 *                              belongs to a worker that no longer exists, and may be taken over.
 *
 * Only TranscodeMediaJob writes them. Two nullable columns, no backfill, no index: rows are reached
 * by id. Safe to run before the new code is live — the old code never reads or writes them.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table media_assets
              add column if not exists processing_token      text,
              add column if not exists processing_claimed_at timestamptz;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table media_assets
              drop column if exists processing_token,
              drop column if exists processing_claimed_at;
        SQL);
    }
};
