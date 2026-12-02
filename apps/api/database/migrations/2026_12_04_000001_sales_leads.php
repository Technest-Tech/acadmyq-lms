<?php

declare(strict_types=1);

use App\Demo\TrialAcademies;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Sales leads — the platform's own pipeline (Super Admin → Sales).
 *
 * A lead here is someone who wrote to us (mostly on WhatsApp, from an ad) about buying Acadmyq
 * itself. `demo_requests` stays the marketing form's inbox and `crm_leads` stays an academy's own
 * student pipeline; neither can hold a trial account or a follow-up date for OUR prospect.
 *
 * PLATFORM-scoped like `demo_requests`: no `academy_id`, every policy is `app.is_super_admin()`.
 * A lead carries a stranger's phone number, so no academy context can ever read one.
 *
 * The trial columns describe the throwaway demo academy built for this lead
 * ({@see TrialAcademies}). `trial_academy_id` is deliberately NOT a foreign key: the
 * academy is removed by the client purge, which runs in that academy's tenant context and could
 * not null a platform row under these policies. The code clears it instead.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table sales_leads (
              id                uuid primary key default uuid_generate_v7(),
              name              text not null,
              academy_name      text,
              -- Digits with an optional leading +. Null for a contact known only by a handle.
              phone             text,
              -- A WhatsApp/Instagram handle, for a contact whose number is hidden.
              handle            text,
              source            text not null default 'FACEBOOK_AD',
              kind              text not null default 'UNKNOWN',
              students_count    integer,
              stage             text not null default 'NEW',
              -- The price or plan we told them, in our own words. One place, so nobody is quoted twice.
              offer             text,
              follow_up_on      date,
              last_contact_at   timestamptz,
              lost_reason       text,
              note              text,
              trial_academy_id  uuid,
              trial_kind        text,
              trial_status      text,
              trial_name        text,
              trial_subdomain   text,
              trial_email       text,
              -- Handed to the lead in a WhatsApp message and shown again on this page: a throwaway
              -- demo login, never a real client's password.
              trial_password    text,
              trial_expires_at  timestamptz,
              trial_error       text,
              created_at        timestamptz not null default now(),
              updated_at        timestamptz not null default now(),
              constraint sales_leads_source_chk
                check (source in ('FACEBOOK_AD', 'INSTAGRAM_AD', 'WEBSITE', 'REFERRAL', 'OTHER')),
              constraint sales_leads_kind_chk
                check (kind in ('QURAN', 'COURSES', 'NURSERY', 'CUSTOM', 'UNKNOWN')),
              constraint sales_leads_stage_chk
                check (stage in ('NEW', 'QUALIFIED', 'TRIAL', 'QUOTED', 'WON', 'LOST')),
              constraint sales_leads_trial_kind_chk
                check (trial_kind is null or trial_kind in ('quran', 'centre')),
              constraint sales_leads_trial_status_chk
                check (trial_status is null or trial_status in ('BUILDING', 'READY', 'FAILED')),
              constraint sales_leads_students_chk
                check (students_count is null or students_count >= 0)
            );

            create index sales_leads_stage_idx on sales_leads (stage, created_at desc);
            create index sales_leads_follow_up_idx on sales_leads (follow_up_on) where follow_up_on is not null;
            create unique index sales_leads_trial_academy_uq on sales_leads (trial_academy_id) where trial_academy_id is not null;

            alter table sales_leads enable row level security;
            alter table sales_leads force row level security;

            create policy sales_leads_all on sales_leads
              for all using (app.is_super_admin()) with check (app.is_super_admin());

            -- What happened with a lead, newest read first: a note, a contact, a stage move, a trial.
            create table sales_lead_events (
              id             uuid primary key default uuid_generate_v7(),
              lead_id        uuid not null references sales_leads (id) on delete cascade,
              kind           text not null,
              body           text not null,
              actor_user_id  uuid,
              actor_name     text,
              created_at     timestamptz not null default now(),
              constraint sales_lead_events_kind_chk check (kind in ('NOTE', 'CONTACT', 'STAGE', 'TRIAL'))
            );

            create index sales_lead_events_lead_idx on sales_lead_events (lead_id, created_at desc);

            alter table sales_lead_events enable row level security;
            alter table sales_lead_events force row level security;

            create policy sales_lead_events_all on sales_lead_events
              for all using (app.is_super_admin()) with check (app.is_super_admin());

            comment on table sales_leads is
              'The platform''s own sales pipeline (prospects for Acadmyq itself). Distinct from demo_requests (marketing form inbox) and crm_leads (an academy''s student pipeline).';
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists sales_lead_events; drop table if exists sales_leads;');
    }
};
