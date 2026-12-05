<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The academy's own wording for the lesson reminder (أنا مسلم, support #8: "نحدد النص الذي يتم
 * إرساله للطلاب بأنفسنا"): one text for the reminder ahead of the lesson, one for "starting now".
 * Null = the built-in message. Placeholders are filled per lesson when the message is written.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table academy_automation_settings
              add column if not exists lesson_reminder_text text,
              add column if not exists lesson_starting_text text;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table academy_automation_settings
              drop column if exists lesson_reminder_text,
              drop column if exists lesson_starting_text;
        SQL);
    }
};
