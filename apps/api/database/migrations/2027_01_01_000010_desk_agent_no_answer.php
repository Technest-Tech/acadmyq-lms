<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * «مش محتاجة رد» (Ahmed 2027-01-01, part of `whatsapp.desks`): the supervision's and the payments
 * desk's assistants end the wait of a conversation whose last word is only a closing ("آمين",
 * "شكراً"), so the team is not told somebody is waiting when nobody is.
 *
 *   • crm_agent_actions — NO_ANSWER: one conversation it took off the waiting list, which the owner
 *     can put back from the log.
 *
 * Additive: nothing changes for an academy without the assistant.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk
              check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE', 'DETAILS', 'CLOSE', 'TRIAL', 'HANDOVER', 'NO_ANSWER'));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            -- The old constraint does not know the new kind.
            alter table crm_agent_actions no force row level security;
            delete from crm_agent_actions where kind = 'NO_ANSWER';
            alter table crm_agent_actions force row level security;

            alter table crm_agent_actions drop constraint if exists crm_agent_actions_kind_chk;
            alter table crm_agent_actions add constraint crm_agent_actions_kind_chk
              check (kind in ('SAY', 'NOTE', 'PLAN', 'RESULT', 'PROPOSE', 'DETAILS', 'CLOSE', 'TRIAL', 'HANDOVER'));
        SQL);
    }
};
