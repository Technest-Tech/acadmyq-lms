<?php

declare(strict_types=1);

use App\Services\Lms\Coupons;
use App\Support\PermissionCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Coupons and a "price before" (docs/lms/v1 V1-10).
 *
 * `course_coupons`: a code the trainer gives out, a percentage or an amount off, for every course or
 * for one. How many times it was used is never stored: it is the number of orders that carry it and
 * were not cancelled ({@see Coupons}), so a cancelled order gives its use back by itself.
 *
 * `course_orders.price_minor` stays what it always was, the amount DUE: every email, receipt screen
 * and total reads it. What the item cost before the coupon, how much came off and which code did it
 * are kept beside it, as they were at that moment. A null `list_price_minor` is an order from before
 * coupons: nothing came off.
 *
 * `compare_at_minor` on a course or a book is words on the page, not money: it is shown crossed out
 * beside the price, and nothing is ever calculated from it.
 *
 * `course_coupon.manage` opens the coupons page. It gives money away, so it is a financial capability
 * and the supervisor does not get it.
 */
return new class extends Migration
{
    private const CODE = 'course_coupon.manage';

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table course_coupons (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              code        text not null,
              kind        text not null,
              value       bigint not null,                              -- percent, or minor units
              course_id   uuid references courses(id) on delete cascade, -- null = every course
              ends_at     timestamptz,                                  -- null = no end
              max_uses    int,                                          -- null = no limit
              is_active   boolean not null default true,
              created_by  uuid,
              created_at  timestamptz not null default now(),
              updated_at  timestamptz not null default now(),
              constraint course_coupons_code_unique unique (academy_id, code),
              constraint course_coupons_kind_chk check (kind in ('PERCENT', 'AMOUNT')),
              constraint course_coupons_value_chk check (value > 0 and (kind <> 'PERCENT' or value <= 100)),
              constraint course_coupons_uses_chk check (max_uses is null or max_uses > 0)
            );

            alter table course_coupons enable row level security;
            alter table course_coupons force row level security;
            create policy tenant_isolation on course_coupons
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table course_orders
              add column list_price_minor bigint,
              add column discount_minor   bigint not null default 0,
              add column coupon_id        uuid references course_coupons(id) on delete set null,
              add column coupon_code      text,
              add constraint course_orders_discount_chk
                check (discount_minor >= 0 and (list_price_minor is null or list_price_minor = price_minor + discount_minor));
            create index course_orders_coupon_idx on course_orders (coupon_id) where coupon_id is not null;

            alter table courses          add column compare_at_minor bigint check (compare_at_minor > 0);
            alter table digital_products add column compare_at_minor bigint check (compare_at_minor > 0);
        SQL);

        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        DB::table('permissions')->updateOrInsert(['code' => self::CODE], ['description' => self::CODE]);
        $id = DB::table('permissions')->where('code', self::CODE)->value('id');
        $knownRoles = DB::table('pg_enum as e')
            ->join('pg_type as t', 't.oid', '=', 'e.enumtypid')
            ->where('t.typname', 'app_role')
            ->pluck('e.enumlabel')
            ->all();
        foreach (PermissionCatalog::roleMap() as $role => $codes) {
            if (in_array($role, $knownRoles, true) && in_array(self::CODE, $codes, true)) {
                DB::table('role_permissions')->updateOrInsert(['role' => $role, 'permission_id' => $id], []);
            }
        }
    }

    public function down(): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        $id = DB::table('permissions')->where('code', self::CODE)->value('id');
        if ($id !== null) {
            DB::table('role_permissions')->where('permission_id', $id)->delete();
            foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
                DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
                DB::table('academy_role_permissions')->where('permission_id', $id)->delete();
            }
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::table('permissions')->where('id', $id)->delete();
        }

        DB::unprepared(<<<'SQL'
            alter table digital_products drop column if exists compare_at_minor;
            alter table courses          drop column if exists compare_at_minor;
            alter table course_orders
              drop constraint if exists course_orders_discount_chk,
              drop column if exists coupon_code,
              drop column if exists coupon_id,
              drop column if exists discount_minor,
              drop column if exists list_price_minor;
            drop policy if exists tenant_isolation on course_coupons;
            drop table if exists course_coupons;
        SQL);
    }
};
