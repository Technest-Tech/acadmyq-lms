<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Why an academy is suspended, and when a module stopped (docs/lms/14 R7, V1-07).
 *
 * A trial that ran out, a module paused for non-payment and a Super Admin switching a client off on
 * purpose all end as `academies.status = 'SUSPENDED'`, told apart only by a free-text reason. The
 * course site has to tell them apart: a lapse keeps the site open to the learners who already bought
 * (App\Services\Lms\SiteStanding), a deliberate suspension closes it.
 *
 *   • `academies.suspension_kind`        LAPSED (the plan's own lifecycle: a trial ran out, a module
 *                                        was paused) or ADMIN (a Super Admin suspended the client, or
 *                                        removed its last module). Written by every writer of a
 *                                        suspension (App\Support\AcademySuspension) and cleared when
 *                                        the suspension is lifted. Read only while status is
 *                                        SUSPENDED; NULL on a suspended row means "cannot tell" and
 *                                        is treated as ADMIN.
 *   • `module_subscriptions.paused_at`   when the module stopped granting (a trial: its end). Counts
 *                                        the learners' window (`lms.lapsed_access_days`). No backfill:
 *                                        a row paused before this column falls back to its trial end,
 *                                        the academy's suspension time, then its last update.
 *
 * Backfill ({@see fill()}): only rows that are suspended now (or were, before being deleted) get a
 * kind. LAPSED only when the reason is one the billing engine itself writes for a lifecycle stop
 * ('Trial expired', 'All module subscriptions paused') AND no Super Admin ever typed that same reason
 * into a suspension of that academy (`academy.suspend` audit). Everything else that is suspended is
 * ADMIN, which is today's behaviour: the course site stays closed. Nothing else is rewritten.
 */
return new class extends Migration
{
    /** The reasons the billing engine writes for a lifecycle stop (App\Support\AcademySuspension). */
    private const LIFECYCLE_REASONS = ['Trial expired', 'All module subscriptions paused'];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table academies
              add column if not exists suspension_kind text;
            alter table academies drop constraint if exists academies_suspension_kind_chk;
            alter table academies
              add constraint academies_suspension_kind_chk
              check (suspension_kind is null or suspension_kind in ('LAPSED', 'ADMIN'));

            alter table module_subscriptions
              add column if not exists paused_at timestamptz;
        SQL);

        $this->fill();
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table module_subscriptions drop column if exists paused_at;
            alter table academies drop constraint if exists academies_suspension_kind_chk;
            alter table academies drop column if exists suspension_kind;
        SQL);
    }

    /** Public so the test suite can run it against fixtures. Returns how many academies got a kind. */
    public function fill(): int
    {
        // One unit, so the tenant settings below hold for every statement (they are transaction-local).
        return DB::transaction(function (): int {
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            $marked = 0;
            // academies is written by a Super Admin only, and audit_log is read academy by academy
            // under FORCE row-level security: one academy at a time, or the audit check sees nothing.
            foreach (DB::table('academies')->pluck('id')->all() as $id) {
                DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $id]);

                $marked += DB::update(<<<'SQL'
                    update academies a
                       set suspension_kind = case
                             when a.suspended_reason in (?, ?)
                              and not exists (select 1 from audit_log l
                                               where l.academy_id = a.id
                                                 and l.action = 'academy.suspend'
                                                 and l.after->>'reason' = a.suspended_reason)
                             then 'LAPSED'
                             else 'ADMIN'
                           end
                     where a.id = ?
                       and a.suspension_kind is null
                       and (case when a.deleted_at is not null then a.status_before_delete else a.status end) = 'SUSPENDED'
                SQL, [...self::LIFECYCLE_REASONS, (string) $id]);
            }
            DB::statement("select set_config('app.current_academy_id', '', true)");

            return $marked;
        });
    }
};
