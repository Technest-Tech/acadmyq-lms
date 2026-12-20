<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::statement('alter table crm_leads add column prospect_age smallint check (prospect_age between 1 and 120)');
    }

    public function down(): void
    {
        DB::statement('alter table crm_leads drop column prospect_age');
    }
};
