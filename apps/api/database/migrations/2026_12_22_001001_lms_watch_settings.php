<?php

declare(strict_types=1);

use App\Services\Lms\LearnerDevices;
use App\Support\Lms\WatchSettings;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * How many devices one learner may stay signed in on, and their name over the video (docs/lms/v1 V1-10).
 *
 * `lms_watch_settings`: the trainer's two choices ({@see WatchSettings}). A course site with no row
 * is one opened after this, and starts at the default. So every client that could already have a
 * learner gets a row here saying "no limit", and nobody's students are signed out by an update: the
 * limit begins the day its owner chooses one.
 *
 * On a learner's token ({@see LearnerDevices}): `device_key` is a random value the browser keeps, so
 * signing in again from the same browser replaces its own place instead of taking another. `device`
 * is what the trainer reads ("iPhone, Safari"). `ended_because` is why a device was signed out, kept
 * so that device can be told; a token that has it is also past its `expires_at`, so it opens nothing.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table lms_watch_settings (
              academy_id    uuid primary key references academies(id) on delete cascade,
              max_devices   int,                              -- null = no limit
              name_on_video boolean not null default false,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              constraint lms_watch_settings_devices_chk check (max_devices is null or max_devices between 1 and 10)
            );

            alter table lms_watch_settings enable row level security;
            alter table lms_watch_settings force row level security;
            create policy tenant_isolation on lms_watch_settings
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table personal_access_tokens
              add column device_key    text,
              add column device        text,
              add column ended_because text;
        SQL);

        // Under RLS a plain insert..select sees no rows: one academy at a time, as itself.
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
            $hasCourses = DB::table('module_subscriptions')->where('academy_id', $academyId)->where('module', 'LMS')->exists()
                || DB::table('learners')->where('academy_id', $academyId)->exists();
            if ($hasCourses) {
                DB::table('lms_watch_settings')->insert(['academy_id' => $academyId, 'max_devices' => null]);
            }
        }
        DB::statement("select set_config('app.current_academy_id', '', true)");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            -- Signed out stays signed out: without its reason a kept row would only be a dead token.
            delete from personal_access_tokens where ended_because is not null;
            alter table personal_access_tokens
              drop column if exists ended_because,
              drop column if exists device,
              drop column if exists device_key;
            drop policy if exists tenant_isolation on lms_watch_settings;
            drop table if exists lms_watch_settings;
        SQL);
    }
};
