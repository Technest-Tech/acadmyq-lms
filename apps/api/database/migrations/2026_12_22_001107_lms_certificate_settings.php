<?php

declare(strict_types=1);

use App\Support\Lms\CertificateSettings;
use App\Support\Lms\StorageSweep;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * What a course's certificate looks like and who gets one (docs/lms/v1 V1-11, step 7;
 * {@see CertificateSettings}).
 *
 * A row without a course is the whole site's; a row with one is that course's own, and the site's no
 * longer applies to it. No row at all is what every site printed before this. `certificate_templates`
 * is the management system's and is not read here.
 *
 * `text` holds only what the trainer wrote: a field left empty prints the ready words. The pictures are
 * foreign keys because that is what {@see StorageSweep} reads before it removes a file.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table course_certificate_settings (
              id                  uuid primary key default uuid_generate_v7(),
              academy_id          uuid not null references academies(id) on delete cascade,
              course_id           uuid references courses(id) on delete cascade,   -- null = the whole site
              enabled             boolean not null default true,
              design              smallint not null check (design between 1 and 32),
              color               text check (color ~ '^#[0-9a-f]{6}$'),          -- null = the site's
              show_logo           boolean not null default false,
              logo_asset_id       uuid references media_assets(id) on delete set null, -- null = the site's
              signature_asset_id  uuid references media_assets(id) on delete set null,
              signature2_asset_id uuid references media_assets(id) on delete set null,
              min_quiz_average    smallint check (min_quiz_average between 1 and 100), -- null = not asked
              text                jsonb not null default '{}',
              created_at          timestamptz not null default now(),
              updated_at          timestamptz not null default now()
            );
            create unique index course_certificate_settings_site_key
              on course_certificate_settings (academy_id) where course_id is null;
            create unique index course_certificate_settings_course_key
              on course_certificate_settings (course_id) where course_id is not null;

            alter table course_certificate_settings enable row level security;
            alter table course_certificate_settings force row level security;
            create policy tenant_isolation on course_certificate_settings
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop policy if exists tenant_isolation on course_certificate_settings;
            drop table if exists course_certificate_settings;
        SQL);
    }
};
