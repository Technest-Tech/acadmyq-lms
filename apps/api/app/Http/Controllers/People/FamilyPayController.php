<?php

declare(strict_types=1);

namespace App\Http\Controllers\People;

use App\Http\Controllers\Controller;
use App\Http\Controllers\FamilyXpayController;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\BrandShareImage;
use App\Support\LessonCount;
use App\Support\ManualPaymentMethods;
use App\Support\PackagePurpose;
use App\Support\ShortToken;
use App\Support\Tenancy;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * One payment link per family (`/f/{token}`). When two children or more owe on their packages, the
 * parent gets ONE page — every child's bill, what it is for, the total, and how to pay it in one
 * transfer — instead of a link per child. The bills are not merged: each package keeps its own
 * invoice, so a package is still marked paid the moment its own money is in (a card pays each bill
 * through its own `/i/` link, which the page links to).
 *
 * The link is the credential (like `/i/` and `/p/`): a {@see ShortToken}, one per guardian, made the
 * first time staff send it and reused after that, so a family always has the same link and it always
 * shows what is owed NOW. A family still on an old 48-character link gets a short one the next time
 * staff send it; the old one keeps opening the page (`pay_token_legacy`). Resolved through
 * app.family_pay_lookup, then read under RLS as that academy with a sentinel GUARDIAN role.
 */
final class FamilyPayController extends Controller
{
    private const UNPAID = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /**
     * The family's due package bills — what the page lists AND what one card payment covers
     * ({@see FamilyXpayController}), so the two can never disagree. Run it
     * under the academy's tenant context.
     */
    public static function dueQuery(string $guardianId): Builder
    {
        return DB::table('lesson_packages as p')
            ->join('students as s', 's.id', '=', 'p.student_id')
            ->join('invoices as i', 'i.id', '=', 'p.invoice_id')
            ->where('s.guardian_id', $guardianId)
            // Set aside on the Due page (the student stopped, chased later): the office is not asking
            // for it now, so the family's link must not either.
            ->whereNull('p.due_set_aside_at')
            // A block moved onto a centre's subscriptions is read from there, or it would list twice.
            ->whereNotExists(fn ($q) => $q->selectRaw('1')->from('centre_subscriptions as moved')->whereColumn('moved.legacy_package_id', 'p.id'))
            ->whereIn('i.status', self::UNPAID)
            ->whereRaw('i.total_minor > i.amount_paid_minor');
    }

    /**
     * The family's due subscription bills (a centre's blocks in lessons, docs/centre-profile/01-*),
     * listed beside the package ones. Same shape of truth: the bill is unpaid.
     */
    public static function dueSubscriptionQuery(string $guardianId): Builder
    {
        return DB::table('centre_subscriptions as cs')
            ->join('students as s', 's.id', '=', 'cs.student_id')
            ->join('invoices as i', 'i.id', '=', 'cs.invoice_id')
            ->where('s.guardian_id', $guardianId)
            ->where('cs.status', '<>', 'CANCELLED')
            ->whereIn('i.status', self::UNPAID)
            ->whereRaw('i.total_minor > i.amount_paid_minor');
    }

    /**
     * Every due bill of the family, each once — what one card payment covers ({@see FamilyXpayController}).
     *
     * @return Collection<int, object{invoice_id: string, currency: string, due_minor: int}>
     */
    public static function dueBills(string $guardianId): Collection
    {
        $columns = ['i.id as invoice_id', 'i.currency', DB::raw('(i.total_minor - i.amount_paid_minor) as due_minor')];

        return self::dueQuery($guardianId)->get($columns)
            ->concat(self::dueSubscriptionQuery($guardianId)->get($columns))
            ->unique('invoice_id')
            ->values();
    }

    /** Does the family owe anything on a package or subscription bill? */
    public static function owes(string $guardianId): bool
    {
        return self::dueQuery($guardianId)->exists() || self::dueSubscriptionQuery($guardianId)->exists();
    }

    /** POST /api/packages/family/{guardianId}/pay-link — the family's link, made if it has none. */
    public function issue(string $guardianId): JsonResponse
    {
        Gate::authorize('package.read');
        Gate::authorize('invoice.send_link');

        $guardian = DB::table('guardians')->where('id', $guardianId)->first(['id', 'pay_token']);
        if ($guardian === null) {
            abort(404, 'Guardian not found.');
        }

        $token = $guardian->pay_token;
        $long = $token !== null && strlen((string) $token) > ShortToken::LENGTH;
        if ($token === null || $long) {
            $changes = $long
                ? ['pay_token_legacy' => $token]
                : ['pay_issued_at' => now()->toIso8601String()];
            $token = ShortToken::make();
            DB::table('guardians')->where('id', $guardianId)->update([
                'pay_token' => $token,
                ...$changes,
                'updated_at' => now()->toIso8601String(),
            ]);
            $ctx = app(AuthContext::class);
            Audit::log($long ? 'guardian.pay_link_shortened' : 'guardian.pay_link_issued', 'guardian', $guardianId, $ctx->academyId, $ctx->userId, $ctx->role);
        }

        return response()->json([
            'url' => AcademyUrl::origin((string) app(AuthContext::class)->academyId).'/f/'.$token,
        ]);
    }

    /**
     * GET /api/f/{token} — the family's page. Every miss (unknown token, deleted family, suspended
     * academy) is the same 404.
     */
    public function publicShow(string $token): JsonResponse
    {
        $row = DB::selectOne('select guardian_id, academy_id from app.family_pay_lookup(?)', [$token]);
        if ($row === null) {
            abort(404, 'Page not found.');
        }

        $ctx = new AuthContext(userId: '', academyId: (string) $row->academy_id, role: 'GUARDIAN', permissions: []);
        app()->instance(AuthContext::class, $ctx);

        $payload = Tenancy::withContext($ctx, fn (): array => $this->build((string) $row->guardian_id, (string) $row->academy_id));

        return response()
            ->json($payload)
            ->header('Cache-Control', 'no-store')
            ->header('X-Robots-Tag', 'noindex, nofollow');
    }

    /**
     * The page's allow-list: names, what each bill is for, amounts and links — never a phone, a
     * price setting or an internal id. A child who has left still owes, so their bill stays.
     *
     * @return array<string, mixed>
     */
    private function build(string $guardianId, string $academyId): array
    {
        $academy = DB::table('academies')->where('id', $academyId)->first(['name', 'brand_display_name', 'brand_logo_url']);
        $guardian = DB::table('guardians')->where('id', $guardianId)->first(['full_name']);
        $origin = AcademyUrl::origin($academyId);

        $rows = self::dueQuery($guardianId)
            ->orderBy('s.full_name')
            ->orderBy('p.sequence_no')
            ->get([
                'p.invoice_id', 'p.status', 'p.bill_timing', 'p.sequence_no', 'p.opened_automatically',
                'p.minutes_consumed', 'p.minutes_overdrawn', 'p.overdraft_invoice_id', 'p.overdraft_absorbed_by',
                'p.label', 'p.course', 'p.minutes_total', 'p.carried_over_minutes',
                's.full_name as child',
                'i.total_minor as invoice_total_minor', 'i.amount_paid_minor as invoice_paid_minor',
                'i.currency', 'i.public_token',
                DB::raw('(select count(*) from lesson_package_credits c where c.package_id = p.id) as lessons'),
            ]);

        $totals = [];
        $items = $rows->map(function (object $p) use ($origin, &$totals): array {
            $due = (int) $p->invoice_total_minor - (int) $p->invoice_paid_minor;
            $totals[$p->currency] = ($totals[$p->currency] ?? 0) + $due;

            return [
                'child' => (string) $p->child,
                'package_no' => (int) $p->sequence_no,
                'label' => (string) $p->label,
                'course' => $p->course,
                'purpose' => PackagePurpose::of($p),
                'lessons' => (int) $p->lessons,
                'minutes' => (int) $p->minutes_total + (int) $p->carried_over_minutes,
                'due_minor' => $due,
                'currency' => (string) $p->currency,
                'url' => $origin.'/i/'.$p->public_token,
            ];
        })->values()->all();

        // The centre's subscriptions in lessons: the bill says what it is for in the family's words.
        $subscriptions = self::dueSubscriptionQuery($guardianId)
            ->orderBy('s.full_name')->orderBy('cs.sequence_no')
            ->get(['cs.invoice_id', 'cs.status', 'cs.sequence_no', 'cs.label', 'cs.course', 'cs.lessons_sold', 's.full_name as child',
                'i.total_minor as invoice_total_minor', 'i.amount_paid_minor as invoice_paid_minor', 'i.currency', 'i.public_token',
                DB::raw('(select count(*) from centre_subscription_lessons l where l.subscription_id = cs.id) as lessons')]);
        foreach ($subscriptions as $cs) {
            $due = (int) $cs->invoice_total_minor - (int) $cs->invoice_paid_minor;
            $totals[$cs->currency] = ($totals[$cs->currency] ?? 0) + $due;
            $items[] = [
                'kind' => 'SUBSCRIPTION',
                'child' => (string) $cs->child,
                'package_no' => (int) $cs->sequence_no,
                'label' => (string) $cs->label,
                'course' => $cs->course,
                'purpose' => (int) $cs->sequence_no <= 1 ? 'NEW' : 'RENEWAL',
                'purpose_text' => [
                    'ar' => 'اشتراك '.LessonCount::ar((int) $cs->lessons_sold).($cs->course !== null ? ' — '.$cs->course : '').((int) $cs->sequence_no > 1 ? ' (تجديد)' : ''),
                    'en' => 'Subscription: '.LessonCount::en((int) $cs->lessons_sold).($cs->course !== null ? ' — '.$cs->course : '').((int) $cs->sequence_no > 1 ? ' (renewal)' : ''),
                ],
                'lessons' => (int) $cs->lessons,
                'lessons_sold' => (int) $cs->lessons_sold,
                'minutes' => null,
                'due_minor' => $due,
                'currency' => (string) $cs->currency,
                'url' => $origin.'/i/'.$cs->public_token,
            ];
        }
        ksort($totals);

        // Only the methods a parent can use from here: the manual ones (wallet, InstaPay, PayPal
        // email, bank, the academy's own text) for the whole amount — public details only — XPay for
        // the whole amount in one card payment (split across the bills when it settles), and the
        // PayPal API checkout — each bill through its own link.
        $methods = DB::table('academy_payment_settings')->where('is_active', true)->pluck('config', 'method');
        $paypal = isset($methods['PAYPAL']) ? json_decode((string) $methods['PAYPAL'], true) : null;
        $bank = isset($methods['BANK_TRANSFER']) ? json_decode((string) $methods['BANK_TRANSFER'], true) : null;

        return [
            'academy' => [
                'name' => (string) ($academy->brand_display_name ?: $academy->name),
                'logo_url' => $academy->brand_logo_url,
                'share_image_url' => BrandShareImage::urlFor($academy->brand_logo_url),
            ],
            'guardian_name' => (string) ($guardian->full_name ?? ''),
            'items' => $items,
            'totals' => collect($totals)->map(fn (int $minor, string $currency): array => ['currency' => $currency, 'amount_minor' => $minor])->values()->all(),
            'bank_transfer' => is_array($bank) ? array_intersect_key($bank, array_flip(['bank_name', 'account_holder', 'account_number', 'iban'])) : null,
            'methods' => ManualPaymentMethods::active(),
            'card' => isset($methods['XPAY']) || (is_array($paypal) && ($paypal['client_id'] ?? '') !== ''),
            'xpay' => isset($methods['XPAY']),
        ];
    }
}
