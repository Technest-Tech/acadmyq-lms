<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The assistant's day calendar may be written short (الإحسان, 2026-12-09, their own layout): one
 * block per hour — "(7:00)", then a "[teacher],student" line for each lesson — instead of a card
 * per lesson. `digest_compact`, off for everyone until switched on.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('alter table whatsapp_assistants add column if not exists digest_compact boolean not null default false');
    }

    public function down(): void
    {
        DB::statement('alter table whatsapp_assistants drop column if exists digest_compact');
    }
};
