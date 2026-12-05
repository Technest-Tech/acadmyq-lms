<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A conduct note or a lesson rating the teacher can read (Sobol, 2026-12-05: the supervisor writes
 * a note for the teacher to mind, and the teacher had nowhere to see it).
 *
 * Chosen per note, on by default for new ones. Everything written before this stays private: it
 * was written when no teacher could read it.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table teacher_conduct_notes add column if not exists shared_with_teacher boolean not null default false;
            alter table teacher_lesson_visits add column if not exists shared_with_teacher boolean not null default false;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table teacher_conduct_notes drop column if exists shared_with_teacher;
            alter table teacher_lesson_visits drop column if exists shared_with_teacher;
        SQL);
    }
};
