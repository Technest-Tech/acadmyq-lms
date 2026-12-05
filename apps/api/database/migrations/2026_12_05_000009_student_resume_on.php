<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A student stopped for a while (أنا مسلم, support #5): the day they come back by themselves.
 * Null = stopped until someone brings them back. Read by `students:resume-paused`.
 * `stop_snapshot` remembers exactly what the stop ended (subscription, teacher, timetable ids), so
 * bringing the student back restores those and nothing older.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared('alter table students add column if not exists resume_on date, add column if not exists stop_snapshot jsonb');
    }

    public function down(): void
    {
        DB::unprepared('alter table students drop column if exists resume_on, drop column if exists stop_snapshot');
    }
};
