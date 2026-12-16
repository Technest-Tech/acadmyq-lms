<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The address a visitor proved is theirs before the site built them a trial. It is how they get
 * back to that trial after closing the page, so it has its own column: `trial_email` is the demo
 * login, and `note` is free text the sales team rewrites.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table sales_leads add column web_trial_email text;
            create index sales_leads_web_trial_email_idx
              on sales_leads (web_trial_email, created_at desc) where web_trial_email is not null;
        SQL);
    }

    public function down(): void
    {
        DB::statement('alter table sales_leads drop column web_trial_email');
    }
};
