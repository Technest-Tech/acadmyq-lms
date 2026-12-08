<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The WhatsApp assistant may post to ONE private number instead of a group (الإحسان, 2026-12-08:
 * the day's lessons go to one person every day), and may leave each lesson's outcome out of the
 * day's calendar (`digest_show_status`): who, with whom and when, nothing else.
 *
 * A row is either a group (`group_jid`) or a number (`recipient_phone`, digits with the country
 * code). A number gets the scheduled calendar only: nothing typed in a private chat is read.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table whatsapp_assistants alter column group_jid drop not null;
            alter table whatsapp_assistants alter column group_name drop not null;
            alter table whatsapp_assistants add column if not exists recipient_phone text;
            alter table whatsapp_assistants add column if not exists digest_show_status boolean not null default true;
            alter table whatsapp_assistants drop constraint if exists whatsapp_assistants_target_chk;
            alter table whatsapp_assistants add constraint whatsapp_assistants_target_chk
              check ((group_jid is not null) <> (recipient_phone is not null));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            delete from whatsapp_assistants where group_jid is null;
            alter table whatsapp_assistants drop constraint if exists whatsapp_assistants_target_chk;
            alter table whatsapp_assistants drop column if exists digest_show_status;
            alter table whatsapp_assistants drop column if exists recipient_phone;
            alter table whatsapp_assistants alter column group_jid set not null;
            alter table whatsapp_assistants alter column group_name set not null;
        SQL);
    }
};
