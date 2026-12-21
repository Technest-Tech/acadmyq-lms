<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A paid period is renewed by the office, once per payment (docs/lms/v1 V1-07, R8, A11).
 *
 * 1. `module_subscription_renewals` — one row per renewal: which module subscription, against what
 *    reference (the payment it answers, or the key the Super Admin screen made for one click), the
 *    period end before and after, who and when. The reference is unique per client and module, so
 *    the same confirmation sent twice can never extend twice (ModuleBilling::renew also takes a lock
 *    first; the index is the floor under it). Tenant-scoped like `module_subscriptions`: the client
 *    reads its own history, and only the Super Admin, inside the client's context, writes it.
 *
 * 2. `app.admin_lms_periods()` — every course-platform client's governing subscription with its
 *    period dates, for the Super Admin's LMS oversight and needs-attention list. Same resolution as
 *    `app.admin_lms_stats()`: a dedicated LMS row, else the live row carrying an LMS plan.
 *
 * 3. `app.my_account_plan()` — what the client's account in the platform book says it agreed to pay
 *    (the running recurring line) and its pay link, for the client's OWNER only. The book is
 *    Super-Admin-only under RLS, so the trainer's dashboard can read it only through this.
 *
 * Nothing here touches an existing row: no period date of any live subscription changes.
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
        $bypass = $this->role('bypass_role');
        $app = $this->role('app_role');

        DB::unprepared(<<<'SQL'
            create table module_subscription_renewals (
              id                  uuid primary key default uuid_generate_v7(),
              academy_id          uuid not null references academies(id) on delete cascade,
              subscription_id     uuid not null references module_subscriptions(id) on delete cascade,
              module              text not null,
              reference           text not null,
              billing_interval    text not null,
              previous_period_end timestamptz,
              period_start        timestamptz not null,
              period_end          timestamptz not null,
              renewed_by          uuid,
              created_at          timestamptz not null default now(),
              constraint module_subscription_renewals_reference_chk
                check (length(reference) between 1 and 120),
              constraint module_subscription_renewals_period_chk
                check (period_end > period_start)
            );

            -- One renewal per reference, per client and module: a re-sent confirmation finds this row.
            create unique index module_subscription_renewals_reference_uidx
              on module_subscription_renewals (academy_id, module, reference);
            create index module_subscription_renewals_subscription_idx
              on module_subscription_renewals (subscription_id, created_at desc);

            alter table module_subscription_renewals enable row level security;
            alter table module_subscription_renewals force row level security;
            -- The client reads its own renewals; only the platform, inside the client's context, writes.
            create policy tenant_isolation on module_subscription_renewals
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id() and app.is_super_admin());
        SQL);

        DB::unprepared(<<<'SQL'
            create or replace function app.admin_lms_periods()
            returns jsonb
            language plpgsql stable security definer
            set search_path = public, app
            as $$
            declare result jsonb;
            begin
              if app.current_role() is distinct from 'SUPER_ADMIN' then
                raise exception 'forbidden: app.admin_lms_periods requires SUPER_ADMIN';
              end if;

              select coalesce(jsonb_agg(jsonb_build_object(
                       'academy_id',           s.academy_id,
                       'module',               s.module,
                       'status',               s.status,
                       'is_trial',             s.is_trial,
                       'trial_end',            s.trial_end,
                       'current_period_start', s.current_period_start,
                       'current_period_end',   s.current_period_end,
                       'billing_interval',     s.billing_interval
                     )), '[]'::jsonb)
                into result
                from (
                  select distinct on (ms.academy_id)
                         ms.academy_id, ms.module, ms.status, ms.is_trial, ms.trial_end,
                         ms.current_period_start, ms.current_period_end, ms.billing_interval
                    from module_subscriptions ms
                    left join plans p on p.id = ms.plan_id
                   where ms.status <> 'ENDED'
                     and (ms.module = 'LMS' or p.module = 'LMS')
                   order by ms.academy_id, (ms.module = 'LMS') desc, ms.created_at desc
                ) s;

              return result;
            end;
            $$;
        SQL);
        DB::unprepared("alter function app.admin_lms_periods() owner to {$bypass};");
        DB::unprepared('revoke all on function app.admin_lms_periods() from public;');
        DB::unprepared("grant execute on function app.admin_lms_periods() to {$app};");

        DB::unprepared(<<<'SQL'
            create or replace function app.my_account_plan()
            returns json
            language plpgsql stable security definer
            set search_path = public, pg_catalog
            as $$
            declare
              v_academy uuid := app.current_academy_id();
              v_client  record;
              v_line    record;
            begin
              -- What the client pays is the owner's business, not the staff's.
              if v_academy is null or app.current_role() is distinct from 'ACADEMY_OWNER' then
                return null;
              end if;
              select id, pay_token into v_client from finance_clients where linked_academy_id = v_academy limit 1;
              if v_client.id is null then
                return null;
              end if;
              -- The running recurring line, picked the way the book picks it (FinanceLedger CLIENTS_SQL).
              select d.amount_minor, d.billing_interval, d.currency
                into v_line
                from finance_deals d
               where d.client_id = v_client.id and d.kind = 'SUBSCRIPTION' and d.status = 'ACTIVE'
               order by (d.ends_on is not null), d.started_on, d.created_at
               limit 1;
              return json_build_object(
                'pay_token', v_client.pay_token,
                'recurring', case when v_line.amount_minor is null then null else json_build_object(
                  'amount_minor', v_line.amount_minor,
                  'interval',     v_line.billing_interval,
                  'currency',     v_line.currency
                ) end
              );
            end;
            $$;
        SQL);
        DB::unprepared("alter function app.my_account_plan() owner to {$bypass};");
        DB::unprepared('revoke all on function app.my_account_plan() from public;');
        DB::unprepared("grant execute on function app.my_account_plan() to {$app};");
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop function if exists app.my_account_plan();
            drop function if exists app.admin_lms_periods();
            drop policy if exists tenant_isolation on module_subscription_renewals;
            drop table if exists module_subscription_renewals;
        SQL);
    }
};
