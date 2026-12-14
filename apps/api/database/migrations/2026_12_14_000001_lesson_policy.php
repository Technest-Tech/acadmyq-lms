<?php

declare(strict_types=1);

use App\Domain\LessonPolicy;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Settings → "سياسة الحصص" (2026-12-14): an academy may write down what an absence and a
 * cancellation cost the student and pay the teacher ({@see LessonPolicy}).
 *
 * NULL (every academy today) = no policy: lessons are recorded exactly as before. The whole answer
 * lives in one jsonb value, `{enabled, rules}`, so switching it off keeps what was typed.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared('alter table academy_settings add column if not exists lesson_policy jsonb;');
    }

    public function down(): void
    {
        DB::unprepared('alter table academy_settings drop column if exists lesson_policy;');
    }
};
