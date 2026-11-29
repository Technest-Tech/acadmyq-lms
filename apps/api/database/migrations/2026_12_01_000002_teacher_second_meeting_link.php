<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A second meeting link per teacher (أنا مسلم, support request #1, 2026-11-23): "a Google Meet link
 * and a Zoom link for each teacher", so every lesson is entered from the platform whichever room it
 * runs in, and the punctuality record stays whole.
 *
 *   teachers.meeting_url_2   the teacher's other room. The Enter button offers both; either press is
 *                            the same `session_joins` record. Null = one room, exactly as before.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared('alter table teachers add column if not exists meeting_url_2 text');
    }

    public function down(): void
    {
        DB::unprepared('alter table teachers drop column if exists meeting_url_2');
    }
};
