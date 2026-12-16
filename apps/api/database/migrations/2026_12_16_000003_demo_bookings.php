<?php

declare(strict_types=1);

use App\Services\DemoBookings;
use App\Services\Whatsapp\PlatformWhatsApp;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Calls and meetings booked on acadmyq.com, and Acadmyq's own WhatsApp number.
 *
 *  - `demo_bookings`: one row per booking, tied to the request it came with. `token` is the private
 *    link the visitor changes or cancels it from.
 *  - `demo_booking_messages`: what has to be sent about a booking, to whom and when. A row is sent
 *    once, and is dropped if the booking moves or is cancelled first ({@see DemoBookings}).
 *  - `platform_whatsapp`: the one number the platform itself sends from ({@see PlatformWhatsApp}).
 *    Academies keep theirs in `academy_automation_settings`, which needs an academy.
 *
 * All three are platform-scoped: no academy context can read a stranger's phone or the number's token.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table demo_bookings (
              id            uuid primary key default uuid_generate_v7(),
              request_id    uuid not null references demo_requests (id) on delete cascade,
              token         text not null unique,
              starts_at     timestamptz not null,
              way           text not null default 'CALL',
              -- E.164, so a message can reach it. The request keeps what the visitor typed.
              phone         text not null,
              locale        text not null default 'ar',
              meeting_url   text,
              status        text not null default 'BOOKED',
              cancelled_by  text,
              cancelled_at  timestamptz,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              constraint demo_bookings_way_chk check (way in ('CALL', 'MEETING')),
              constraint demo_bookings_status_chk check (status in ('BOOKED', 'CANCELLED')),
              constraint demo_bookings_by_chk check (cancelled_by is null or cancelled_by in ('VISITOR', 'OFFICE'))
            );
            create unique index demo_bookings_time_uq on demo_bookings (starts_at) where status = 'BOOKED';
            create index demo_bookings_phone_idx on demo_bookings (phone, starts_at) where status = 'BOOKED';

            create table demo_booking_messages (
              id                   uuid primary key default uuid_generate_v7(),
              booking_id           uuid not null references demo_bookings (id) on delete cascade,
              audience             text not null,
              kind                 text not null,
              status               text not null default 'PENDING',
              next_attempt_at      timestamptz not null default now(),
              expires_at           timestamptz not null,
              attempts             integer not null default 0,
              error                text,
              provider_message_id  text,
              sent_at              timestamptz,
              delivered_at         timestamptz,
              created_at           timestamptz not null default now(),
              constraint demo_booking_messages_audience_chk check (audience in ('VISITOR', 'OFFICE')),
              constraint demo_booking_messages_kind_chk
                check (kind in ('BOOKED', 'MOVED', 'CANCELLED', 'LINK', 'DAY_BEFORE', 'HOUR_BEFORE')),
              constraint demo_booking_messages_status_chk
                check (status in ('PENDING', 'SENDING', 'SENT', 'FAILED', 'EXPIRED', 'DROPPED'))
            );
            create index demo_booking_messages_due_idx on demo_booking_messages (next_attempt_at) where status = 'PENDING';
            create index demo_booking_messages_booking_idx on demo_booking_messages (booking_id, created_at);
            create index demo_booking_messages_provider_idx on demo_booking_messages (provider_message_id)
              where provider_message_id is not null;

            create table platform_whatsapp (
              id            integer primary key default 1,
              session_id    text,
              token         text, -- encrypted
              state         text,
              phone         text,
              -- Where the office hears about bookings. Not necessarily the linked number.
              notify_phone  text,
              updated_at    timestamptz not null default now(),
              constraint platform_whatsapp_one_chk check (id = 1)
            );

            alter table demo_bookings enable row level security;
            alter table demo_bookings force row level security;
            create policy demo_bookings_all on demo_bookings
              for all using (app.is_super_admin()) with check (app.is_super_admin());
            alter table demo_booking_messages enable row level security;
            alter table demo_booking_messages force row level security;
            create policy demo_booking_messages_all on demo_booking_messages
              for all using (app.is_super_admin()) with check (app.is_super_admin());
            alter table platform_whatsapp enable row level security;
            alter table platform_whatsapp force row level security;
            create policy platform_whatsapp_all on platform_whatsapp
              for all using (app.is_super_admin()) with check (app.is_super_admin());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists platform_whatsapp; drop table if exists demo_booking_messages; drop table if exists demo_bookings;');
    }
};
