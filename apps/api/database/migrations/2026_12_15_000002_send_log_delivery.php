<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The send log learns whether a message ARRIVED, not only whether the gateway took it.
 *
 * Until now a row said SENT the moment the gateway accepted the message, and the Super Admin
 * "delivery rate" was sent ÷ (sent + failed) — a number that stayed at 100% while a broken login
 * was sending messages no phone could open (Tawba, 2026-11-13: every reminder left, none arrived).
 *
 *   • delivered_at / read_at — stamped by the gateway's `message.status` webhook.
 *   • delivery_tracked       — false on every row written before this migration (nobody recorded
 *     their receipts, so they must not count as "never arrived"), true by default from now on.
 *   • app.admin_automation_overview() adds, per academy, how many of the last 7 days' gateway
 *     messages were tracked and how many of those arrived. The last half hour is left out: a
 *     receipt needs the recipient's phone to be online.
 */
return new class extends Migration
{
    private function role(string $key): string
    {
        $role = (string) config("database.rls.{$key}");
        if (! preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $role)) {
            throw new RuntimeException("Invalid RLS role identifier for {$key}: {$role}");
        }

        return $role;
    }

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table automation_send_log
              add column if not exists delivered_at timestamptz,
              add column if not exists read_at timestamptz,
              add column if not exists delivery_tracked boolean not null default false;
            alter table automation_send_log alter column delivery_tracked set default true;

            create index if not exists automation_send_log_provider_msg_idx
              on automation_send_log (academy_id, provider_message_id)
              where provider_message_id is not null;
        SQL);

        $this->define(withDelivery: true);
    }

    public function down(): void
    {
        $this->define(withDelivery: false);

        DB::unprepared(<<<'SQL'
            drop index if exists automation_send_log_provider_msg_idx;
            alter table automation_send_log
              drop column if exists delivered_at,
              drop column if exists read_at,
              drop column if exists delivery_tracked;
        SQL);
    }

    private function define(bool $withDelivery): void
    {
        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');

        $deliveryCte = $withDelivery
            ? "delivery as (
                 select academy_id,
                        count(*) as tracked_count,
                        count(*) filter (where delivered_at is not null) as delivered_count
                 from automation_send_log
                 where delivery_tracked
                   and status = 'SENT'
                   and transport = 'WASENDER'
                   and provider_message_id is not null
                   and created_at > now() - interval '7 days'
                   and created_at < now() - interval '30 minutes'
                 group by academy_id
               ),"
            : '';
        $deliveryFields = $withDelivery
            ? "'tracked_count', coalesce(dl.tracked_count, 0), 'delivered_count', coalesce(dl.delivered_count, 0),"
            : '';
        $deliveryJoin = $withDelivery ? 'left join delivery dl on dl.academy_id = a.id' : '';

        DB::unprepared(<<<SQL
            create or replace function app.admin_automation_overview()
            returns jsonb
            language plpgsql stable security definer
            set search_path = public, app
            as \$\$
            declare result jsonb;
            begin
              if app.current_role() is distinct from 'SUPER_ADMIN' then
                raise exception 'forbidden: app.admin_automation_overview requires SUPER_ADMIN';
              end if;

              with keycounts as (
                select academy_id, count(*) as api_key_count
                from whatsapp_api_keys
                where revoked_at is null
                group by academy_id
              ),
              {$deliveryCte}
              sendcounts as (
                select academy_id,
                       count(*) filter (where status = 'SENT')    as sent_count,
                       count(*) filter (where status = 'FAILED')  as failed_count,
                       count(*) filter (where status = 'SKIPPED') as skipped_count
                from automation_send_log
                where created_at > now() - interval '30 days'
                group by academy_id
              )
              select jsonb_build_object(
                'academies', (
                  select coalesce(jsonb_agg(jsonb_build_object(
                    'academy_id',              a.id,
                    'academy_name',            a.name,
                    'academy_status',          a.status,
                    'type1_billing_enabled',   coalesce(s.type1_billing_enabled, false),
                    'type2_lessons_enabled',   coalesce(s.type2_lessons_enabled, false),
                    'has_token',               (s.wasender_token is not null),
                    'wasender_session_status', s.wasender_session_status,
                    'api_key_count',           coalesce(kc.api_key_count, 0),
                    {$deliveryFields}
                    'sent_count',              coalesce(sc.sent_count, 0),
                    'failed_count',            coalesce(sc.failed_count, 0),
                    'skipped_count',           coalesce(sc.skipped_count, 0)
                  ) order by a.name), '[]'::jsonb)
                  from academies a
                  left join academy_automation_settings s on s.academy_id = a.id
                  left join sendcounts sc on sc.academy_id = a.id
                  left join keycounts kc on kc.academy_id = a.id
                  {$deliveryJoin}
                )
              )
              into result;

              return result;
            end;
            \$\$;
        SQL);

        DB::unprepared("alter function app.admin_automation_overview() owner to {$bypass};");
        DB::unprepared('revoke all on function app.admin_automation_overview() from public;');
        DB::unprepared("grant execute on function app.admin_automation_overview() to {$app};");
    }
};
