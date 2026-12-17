<?php

declare(strict_types=1);

use App\Services\DemoBookings;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A request sent from the site without a time is answered on WhatsApp too (2026-12-17): someone asked
 * for a meeting, left the time empty, and neither side heard a word. A message now belongs to a
 * booking or, for those, to the request itself ({@see DemoBookings::received()}).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table demo_booking_messages alter column booking_id drop not null;
            alter table demo_booking_messages add column request_id uuid references demo_requests (id) on delete cascade;
            alter table demo_booking_messages add constraint demo_booking_messages_about_chk
              check ((booking_id is null) <> (request_id is null));
            alter table demo_booking_messages drop constraint demo_booking_messages_kind_chk;
            alter table demo_booking_messages add constraint demo_booking_messages_kind_chk
              check (kind in ('BOOKED', 'MOVED', 'CANCELLED', 'LINK', 'DAY_BEFORE', 'HOUR_BEFORE', 'REQUEST'));
            create index demo_booking_messages_request_idx on demo_booking_messages (request_id) where request_id is not null;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            delete from demo_booking_messages where request_id is not null;
            alter table demo_booking_messages drop constraint demo_booking_messages_kind_chk;
            alter table demo_booking_messages add constraint demo_booking_messages_kind_chk
              check (kind in ('BOOKED', 'MOVED', 'CANCELLED', 'LINK', 'DAY_BEFORE', 'HOUR_BEFORE'));
            alter table demo_booking_messages drop constraint demo_booking_messages_about_chk;
            alter table demo_booking_messages drop column request_id;
            alter table demo_booking_messages alter column booking_id set not null;
        SQL);
    }
};
