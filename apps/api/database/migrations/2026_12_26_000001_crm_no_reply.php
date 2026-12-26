<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "No answer" as a state of its own. Nobody picking up changes nothing about what the lead is
 * waiting for (a payment, a booked trial), so it is a flag next to them and not a status that
 * would replace them.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::statement('alter table crm_leads add column no_reply boolean not null default false');
        $this->fill();
    }

    /**
     * The leads whose last call went unanswered. Row security is forced on every table here, for
     * the migration's own user too: nothing is visible without a role and an academy.
     */
    public function fill(): int
    {
        return DB::transaction(function (): int {
            $before = DB::selectOne("select current_setting('app.current_role', true) as role, current_setting('app.current_academy_id', true) as academy");
            $marked = 0;
            DB::select("select set_config('app.current_role', 'SUPER_ADMIN', true)");
            foreach (DB::table('academies')->pluck('id') as $academy) {
                DB::select("select set_config('app.current_academy_id', ?, true)", [$academy]);
                $marked += DB::update(<<<'SQL'
                    update crm_leads l set no_reply = true
                    where l.academy_id = ? and l.status not in ('SUBSCRIBED', 'LOST')
                      and l.next_action is distinct from 'REPLY'
                      and 'NO_REPLY' = (
                          select a.meta->>'result' from crm_lead_activities a
                          where a.lead_id = l.id and a.meta->>'event' in ('CONTACT', 'TRIAL_TASK')
                          order by a.created_at desc, a.id desc limit 1)
                SQL, [$academy]);
            }
            DB::select("select set_config('app.current_role', ?, true), set_config('app.current_academy_id', ?, true)", [$before->role ?? '', $before->academy ?? '']);

            return $marked;
        });
    }

    public function down(): void
    {
        DB::statement('alter table crm_leads drop column no_reply');
    }
};
