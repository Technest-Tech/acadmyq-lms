<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** The contact form also takes people who want a website or platform made for them (CUSTOM_BUILD). */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table demo_requests drop constraint demo_requests_product_chk;
            alter table demo_requests add constraint demo_requests_product_chk
              check (product in ('COURSE_PLATFORM', 'ACADEMY_MANAGEMENT', 'CUSTOM_BUILD', 'UNDECIDED'));
        SQL);
    }

    public function down(): void
    {
        // `not valid`: requests already received stay as they were written.
        DB::unprepared(<<<'SQL'
            alter table demo_requests drop constraint demo_requests_product_chk;
            alter table demo_requests add constraint demo_requests_product_chk
              check (product in ('COURSE_PLATFORM', 'ACADEMY_MANAGEMENT', 'UNDECIDED')) not valid;
        SQL);
    }
};
