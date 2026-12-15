<?php

declare(strict_types=1);
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
 create table sales_demo_slots (
   starts_at timestamptz primary key,
   booked boolean not null default false,
   constraint half_hour_slot check (mod(extract(epoch from starts_at),1800)=0)
 );
 alter table sales_demo_slots enable row level security;
 alter table sales_demo_slots force row level security;
 create policy slot_manage on sales_demo_slots for all using (app.is_super_admin()) with check (app.is_super_admin());
 create policy slot_read on sales_demo_slots for select using (true);
 create policy slot_take on sales_demo_slots for update using (not booked and starts_at>now()) with check (booked);
 SQL);
    }

    public function down(): void
    {
        DB::statement('drop table if exists sales_demo_slots');
    }
};
