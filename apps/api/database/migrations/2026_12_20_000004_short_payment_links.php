<?php

declare(strict_types=1);

use App\Support\ShortToken;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Short payment links (Ahmed 2026-12-20: "the link is too long and looks bad").
 *
 *   • New bills and family links take a 12-character code ({@see ShortToken}); they were 22 and 48.
 *   • `invoices.public_token_legacy` / `guardians.pay_token_legacy` keep the long code a family may
 *     already have in their chat: every function that opens a page or a checkout by code reads both.
 *   • Bills still unpaid get their short code here, so the next message copied is already short. A
 *     family's link is shortened the next time staff send it (FamilyPayController::issue()).
 *   • `app.public_invoice_by_token()` also returns the academy's logo and display name, for the bill
 *     page and the preview WhatsApp draws from it.
 *
 * Safe to run before the new code is live: the old code keeps reading `public_token`.
 * The functions are patched in place from their live definition, like 2026_11_25_000001.
 */
return new class extends Migration
{
    private const UNPAID = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /** @var array<string, list<array{0:string,1:string}>> */
    private const PATCHES = [
        'app.public_invoice_by_token(text)' => [
            ['where i.public_token = token', 'where (i.public_token = token or i.public_token_legacy = token)'],
            ['a.name                                                         as academy_name,', "a.name as academy_name, a.brand_logo_url as academy_logo_url, coalesce(nullif(trim(a.brand_display_name), ''), a.name) as academy_display_name,"],
            ["'academy_name',      v_invoice.academy_name,", "'academy_name',      v_invoice.academy_name, 'academy_logo_url', v_invoice.academy_logo_url, 'academy_display_name', v_invoice.academy_display_name,"],
        ],
        'app.paypal_config_by_token(text)' => [
            ['where i.public_token = p_token', 'where (i.public_token = p_token or i.public_token_legacy = p_token)'],
        ],
        'app.xpay_config_by_token(text)' => [
            ['where i.public_token = p_token', 'where (i.public_token = p_token or i.public_token_legacy = p_token)'],
        ],
        'app.family_pay_lookup(text)' => [
            ['where g.pay_token = p_token', 'where (g.pay_token = p_token or g.pay_token_legacy = p_token)'],
        ],
    ];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table invoices add column public_token_legacy text;
            create unique index invoices_public_token_legacy_uidx
              on invoices (public_token_legacy) where public_token_legacy is not null;
            alter table guardians add column pay_token_legacy text;
            create unique index guardians_pay_token_legacy_uidx
              on guardians (pay_token_legacy) where pay_token_legacy is not null;
        SQL);

        foreach (self::PATCHES as $function => $swaps) {
            $this->patch($function, $swaps);
        }

        // `updated_at` stays as it was: it dates a part-paid bill's old payment when an academy
        // switches receipts on (Ledger::adopt()), so a bulk touch would move that money to today.
        DB::unprepared('alter table invoices disable trigger trg_set_updated_at');
        $this->eachAcademy(function (): void {
            $bills = DB::table('invoices')->whereIn('status', self::UNPAID)
                ->whereRaw('length(public_token) > ?', [ShortToken::LENGTH])->pluck('public_token', 'id');
            foreach ($bills as $id => $long) {
                DB::table('invoices')->where('id', $id)->update(['public_token' => ShortToken::make(), 'public_token_legacy' => $long]);
            }
        });
        DB::unprepared('alter table invoices enable trigger trg_set_updated_at');
    }

    public function down(): void
    {
        // The long codes go back first: they are the ones the old functions can find.
        DB::unprepared('alter table invoices disable trigger trg_set_updated_at');
        $this->eachAcademy(function (): void {
            DB::table('invoices')->whereNotNull('public_token_legacy')->update(['public_token' => DB::raw('public_token_legacy')]);
            DB::table('guardians')->whereNotNull('pay_token_legacy')->update(['pay_token' => DB::raw('pay_token_legacy')]);
        });
        DB::unprepared('alter table invoices enable trigger trg_set_updated_at');

        foreach (self::PATCHES as $function => $swaps) {
            $this->patch($function, array_map(fn (array $p): array => [$p[1], $p[0]], $swaps));
        }

        DB::unprepared(<<<'SQL'
            drop index if exists invoices_public_token_legacy_uidx;
            alter table invoices drop column public_token_legacy;
            drop index if exists guardians_pay_token_legacy_uidx;
            alter table guardians drop column pay_token_legacy;
        SQL);
    }

    /** invoices and guardians are under RLS: one academy at a time. */
    private function eachAcademy(callable $work): void
    {
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
            $work();
        }
        DB::statement("select set_config('app.current_academy_id', '', true)");
        DB::statement("select set_config('app.current_role', '', true)");
    }

    /**
     * Swap expressions in a live function body; fail loudly unless each is there exactly once.
     *
     * @param  list<array{0:string,1:string}>  $swaps
     */
    private function patch(string $function, array $swaps): void
    {
        $def = (string) DB::selectOne('select pg_get_functiondef(?::regprocedure) as def', [$function])->def;

        foreach ($swaps as [$from, $to]) {
            if (substr_count($def, $from) !== 1) {
                throw new RuntimeException("{$function}: '{$from}' not found exactly once — patch it by hand.");
            }
            $def = str_replace($from, $to, $def);
        }

        DB::unprepared($def);
    }
};
