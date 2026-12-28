<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * متابعة المستعجل لحد الإغلاق (Ahmed 2026-12-28): after the owner has been told of a matter the
 * group is no longer reminded every half hour for ever. It is reminded a few times, further and
 * further apart, and then the matter only stays on the lists. `again_count` is how many of those
 * reminders went out. A matter the team says is dealt with where we cannot see keeps what they
 * said: `closed_ref` is their message on the group, `closed_note` its words.
 *
 * Additive. See App\Services\Crm\UrgentMatters.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_urgent_matters add column if not exists again_count smallint not null default 0;
            alter table crm_urgent_matters add column if not exists closed_ref text;
            alter table crm_urgent_matters add column if not exists closed_note text;
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_urgent_matters drop column if exists closed_note;
            alter table crm_urgent_matters drop column if exists closed_ref;
            alter table crm_urgent_matters drop column if exists again_count;
            SQL);
    }
};
