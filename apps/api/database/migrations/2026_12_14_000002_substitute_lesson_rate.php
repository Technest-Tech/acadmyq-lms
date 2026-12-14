<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A substitute lesson's own hourly price (أنا مسلم, support request #2, 2026-12-05): what covering
 * a lesson pays differs by student and by teacher, so the office may type it for that one lesson.
 *
 * NULL (every lesson today) = priced as before: the kind's rate when the academy set one, else the
 * substitute's own. It belongs to a substitute lesson only, so it leaves with the substitute.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table sessions add column if not exists substitute_rate_minor bigint;
            alter table sessions drop constraint if exists sessions_substitute_rate_chk;
            alter table sessions add constraint sessions_substitute_rate_chk
              check (substitute_rate_minor is null or (substitute_rate_minor >= 0 and original_teacher_id is not null));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table sessions drop constraint if exists sessions_substitute_rate_chk;
            alter table sessions drop column if exists substitute_rate_minor;
        SQL);
    }
};
