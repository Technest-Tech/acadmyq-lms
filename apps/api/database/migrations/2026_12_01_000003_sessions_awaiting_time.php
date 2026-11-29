<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "Excused — the new time comes later" (أنا مسلم, support request #4, 2026-11-25). A student excuses
 * themselves hours ahead, but the make-up time is only agreed after the original slot has passed, so
 * the office left the lesson SCHEDULED until then — and the reminder went to the student's group.
 *
 *   sessions.awaiting_time_since   set when the lesson is moved with no time yet. The row becomes
 *                                  RESCHEDULED at once (no reminder, no "not marked" alert, nothing
 *                                  billed or paid — exactly like any reschedule), but no successor
 *                                  exists until the office picks the time. Such a row with no
 *                                  successor is the "waiting for a time" list.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table sessions add column if not exists awaiting_time_since timestamptz;
            create index if not exists sessions_awaiting_time_idx
              on sessions (academy_id, scheduled_at_utc) where awaiting_time_since is not null;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index if exists sessions_awaiting_time_idx;
            alter table sessions drop column if exists awaiting_time_since;
        SQL);
    }
};
