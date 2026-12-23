<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The company's own desk (Super Admin → today's work, team, accounts, performance): what Acadmyq
 * itself spends, who works on it, what they are paid, and the tasks nobody but the owner knows about.
 *
 *  company_members       the people who work here. A name and a job, NOT a login: roles and access
 *                        stay in `users` / `user_roles`. The owner is not a row; null means the owner.
 *  company_salaries      one salary paid for one month. Written when it is paid, at what was paid.
 *  company_expenses      what the company spent, in EGP. FIXED repeats every month from `spent_on`
 *                        until `ended_on`; VARIABLE and MARKETING belong to the month of `spent_on`.
 *                        A MARKETING row also carries what the campaign brought.
 *  company_client_costs  what running one client costs us a month. No row = nobody has said, which
 *                        the pages show as unknown, never as zero.
 *  company_tasks         tasks written by hand, on their own or about a client.
 *  company_work_marks    what the owner decided about one item of today's list (`ticket:<id>`,
 *                        `lead:<id>`, `dues_late:<id>` …): put off until a day, or given to somebody.
 *                        The item itself is never stored: it is read from the section it comes from.
 *  company_guides        the written how-to notes on the support page.
 *
 * PLATFORM-scoped like `sales_leads`: every policy is `app.is_super_admin()`. The client is held in
 * `client_id`, not `academy_id`, because these rows are ours ABOUT a client and that client must never
 * read them; the foreign key's cascade removes them with the client. Re-runnable.
 */
return new class extends Migration
{
    private const TABLES = [
        'company_members', 'company_salaries', 'company_expenses', 'company_client_costs',
        'company_tasks', 'company_work_marks', 'company_guides',
    ];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists company_members (
              id            uuid primary key default uuid_generate_v7(),
              name          text not null,
              role          text not null,
              salary_minor  bigint not null default 0,
              active        boolean not null default true,
              created_at    timestamptz not null default now(),
              updated_at    timestamptz not null default now(),
              constraint company_members_name_chk check (char_length(btrim(name)) between 1 and 120),
              constraint company_members_role_chk check (role in ('FINANCE','SUPPORT','SALES','OPERATIONS')),
              constraint company_members_salary_chk check (salary_minor >= 0)
            );
            create unique index if not exists company_members_name_uq on company_members (lower(btrim(name)));

            create table if not exists company_salaries (
              id            uuid primary key default uuid_generate_v7(),
              member_id     uuid not null references company_members (id) on delete restrict,
              month         date not null,
              amount_minor  bigint not null,
              paid_at       timestamptz not null default now(),
              paid_by_name  text,
              constraint company_salaries_month_chk check (extract(day from month) = 1),
              constraint company_salaries_amount_chk check (amount_minor > 0),
              constraint company_salaries_once_uq unique (member_id, month)
            );

            create table if not exists company_expenses (
              id               uuid primary key default uuid_generate_v7(),
              title            text not null,
              -- Which part of the business it is for; null = the whole company.
              scope            text,
              category         text not null,
              amount_minor     bigint not null,
              spent_on         date not null,
              -- FIXED only: the first month it no longer counts in.
              ended_on         date,
              leads_count      integer,
              customers_count  integer,
              created_by_name  text,
              removed_at       timestamptz,
              -- Why it was removed, or why a fixed one was stopped.
              removed_reason   text,
              created_at       timestamptz not null default now(),
              constraint company_expenses_title_chk check (char_length(btrim(title)) between 1 and 200),
              constraint company_expenses_scope_chk check (scope is null or scope in ('quran','centre','courses','whatsapp')),
              constraint company_expenses_category_chk check (category in ('FIXED','VARIABLE','MARKETING')),
              constraint company_expenses_amount_chk check (amount_minor > 0),
              constraint company_expenses_ended_chk check (ended_on is null or category = 'FIXED'),
              constraint company_expenses_campaign_chk check (
                (category = 'MARKETING' and leads_count >= 0 and customers_count between 0 and leads_count)
                or (category <> 'MARKETING' and leads_count is null and customers_count is null)
              )
            );
            create index if not exists company_expenses_spent_idx on company_expenses (spent_on desc) where removed_at is null;

            create table if not exists company_client_costs (
              client_id      uuid primary key references academies (id) on delete cascade,
              monthly_minor  bigint not null,
              updated_at     timestamptz not null default now(),
              constraint company_client_costs_chk check (monthly_minor >= 0)
            );

            create table if not exists company_tasks (
              id               uuid primary key default uuid_generate_v7(),
              title            text not null,
              scope            text,
              client_id        uuid references academies (id) on delete cascade,
              due_on           date not null,
              member_id        uuid references company_members (id) on delete set null,
              created_by_name  text,
              done_at          timestamptz,
              created_at       timestamptz not null default now(),
              constraint company_tasks_title_chk check (char_length(btrim(title)) between 1 and 200),
              constraint company_tasks_scope_chk check (scope is null or scope in ('quran','centre','courses','whatsapp'))
            );
            create index if not exists company_tasks_open_idx on company_tasks (due_on) where done_at is null;

            create table if not exists company_work_marks (
              item        text primary key,
              put_off_to  date,
              reason      text,
              member_id   uuid references company_members (id) on delete set null,
              updated_at  timestamptz not null default now(),
              constraint company_work_marks_item_chk check (item ~ '^[a-z_]+:[A-Za-z0-9:_\-]{1,120}$')
            );

            create table if not exists company_guides (
              id          uuid primary key default uuid_generate_v7(),
              title       text not null,
              body        text not null,
              created_at  timestamptz not null default now(),
              updated_at  timestamptz not null default now(),
              constraint company_guides_title_chk check (char_length(btrim(title)) between 1 and 160)
            );
        SQL);

        foreach (self::TABLES as $table) {
            DB::unprepared(<<<SQL
                alter table {$table} enable row level security;
                alter table {$table} force row level security;
                drop policy if exists {$table}_all on {$table};
                create policy {$table}_all on {$table}
                  for all using (app.is_super_admin()) with check (app.is_super_admin());
            SQL);
        }
    }

    public function down(): void
    {
        foreach (array_reverse(self::TABLES) as $table) {
            DB::unprepared("drop table if exists {$table} cascade;");
        }
    }
};
