<?php

declare(strict_types=1);

use App\Services\TermBreak;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The break between two terms (Lingo, 2026-12-12; `term_break`, opt-in). It is a holiday like any
 * other for the lessons — its days are closed, what stood on them is cancelled, removing it brings
 * them back — so it lives in `academy_holidays`, told apart by `kind`. What the kind adds is the
 * money: a month that the term's end cuts short is charged for the lessons before it only, and no
 * new month is raised until the day work resumes ({@see TermBreak}).
 *
 * Every row there is today a plain holiday, and stays one: the default.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table academy_holidays
              add column kind text not null default 'HOLIDAY',
              add constraint academy_holidays_kind_chk check (kind in ('HOLIDAY', 'TERM_BREAK'));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table academy_holidays
              drop constraint if exists academy_holidays_kind_chk,
              drop column if exists kind;
        SQL);
    }
};
