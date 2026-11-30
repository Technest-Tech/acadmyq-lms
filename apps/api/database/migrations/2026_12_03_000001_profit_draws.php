<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * صرف من الأرباح — money the owner takes out of the profit (Lingo 2026-11-30, `profit_draws`).
 *
 * It leaves an account like an expense (the wallet, InstaPay…), so the account's balance counts it,
 * but it is not an expense: the month's profit is worked out before it, and the owner's report says
 * how that profit was spent. `profit_year/month` is the month whose profit it comes out of — a draw
 * made on the 2nd may well be last month's. Only the owner records or reads one.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table if not exists profit_draws (
              id               uuid primary key default uuid_generate_v7(),
              academy_id       uuid not null references academies(id),
              number           text not null,
              cash_account_id  uuid not null references cash_accounts(id),
              drawn_on         date not null,
              profit_year      integer not null,
              profit_month     integer not null,
              amount_minor     bigint not null,
              currency         char(3) not null,
              purpose          text not null,
              description      text,
              created_by       uuid references users(id),
              created_at       timestamptz not null default now(),
              updated_at       timestamptz,
              voided_at        timestamptz,
              voided_by        uuid references users(id),
              void_reason      text,
              constraint profit_draws_amount_chk check (amount_minor > 0),
              constraint profit_draws_month_chk check (profit_month between 1 and 12),
              constraint profit_draws_void_chk check ((voided_at is null) = (void_reason is null))
            );
            create unique index if not exists profit_draws_number_uidx on profit_draws (academy_id, number);
            create index if not exists profit_draws_account_idx on profit_draws (cash_account_id, drawn_on);
            create index if not exists profit_draws_month_idx on profit_draws (academy_id, profit_year, profit_month);

            alter table profit_draws enable row level security;
            alter table profit_draws force row level security;
            drop policy if exists tenant_isolation on profit_draws;
            create policy tenant_isolation on profit_draws
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared('drop table if exists profit_draws');
    }
};
