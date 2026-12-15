<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A deleted client's contracts are deleted with it — and come back with it.
 *
 * Deleting a client (2026_12_15_000001) closed the academy and left its agreement running in the
 * accounts book: still a subscription in the count and the monthly income, still owing a new cycle
 * every month. The book now has a fourth state for a line, DELETED: nothing was removed, and no
 * figure counts it. Every sum in the book — what is owed, what is late, the subscriptions, the
 * monthly income, the nightly roll of cycles, the reminders — reads `status = 'ACTIVE'`, so a line
 * in this state drops out of all of them without each growing a second test. Restoring the client
 * puts its lines back on ACTIVE (App\Services\PlatformAccounts).
 *
 * `fill()` puts the lines of the clients that are deleted today into that state.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table finance_deals drop constraint if exists finance_deals_status_chk;
            alter table finance_deals add constraint finance_deals_status_chk
              check (status in ('ACTIVE', 'COMPLETED', 'CANCELLED', 'DELETED'));
        SQL);

        $this->fill();
    }

    public function down(): void
    {
        DB::transaction(function (): void {
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
            DB::update("update finance_deals set status = 'ACTIVE' where status = 'DELETED'");
        });

        DB::unprepared(<<<'SQL'
            alter table finance_deals drop constraint if exists finance_deals_status_chk;
            alter table finance_deals add constraint finance_deals_status_chk
              check (status in ('ACTIVE', 'COMPLETED', 'CANCELLED'));
        SQL);
    }

    /**
     * The running lines of every client that is deleted now. The book and the academies list are
     * both the Super Admin's to read (FORCE row-level security), so the role is set for the
     * transaction; without it the update would match no row and say nothing.
     *
     * @return int lines moved
     */
    public function fill(): int
    {
        return DB::transaction(function (): int {
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            return DB::update(<<<'SQL'
                update finance_deals d
                   set status = 'DELETED', updated_at = now()
                  from finance_clients c
                  join academies a on a.id = c.linked_academy_id
                 where c.id = d.client_id
                   and a.deleted_at is not null
                   and d.status = 'ACTIVE'
            SQL);
        });
    }
};
