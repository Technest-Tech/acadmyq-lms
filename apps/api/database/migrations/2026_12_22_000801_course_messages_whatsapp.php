<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A course site's order messages by WhatsApp (App\Services\Lms\LmsWhatsApp): the trainer's own
 * switch, off until they turn it on. It sits beside the number it sends from.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('alter table academy_automation_settings add column if not exists course_messages_enabled boolean not null default false');
    }

    public function down(): void
    {
        DB::statement('alter table academy_automation_settings drop column if exists course_messages_enabled');
    }
};
