<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\BillPayments;
use App\Services\Ledger;
use App\Services\LessonPackages;
use App\Services\PackageBillTwins;
use App\Support\AuthContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Throwable;

/**
 * Taking a family's money for its packages: every child's package marked paid in one go, and the
 * question "is this the money already on that other bill?" answered before it is counted twice.
 */
final class PackagePaymentController extends Controller
{
    /**
     * POST /api/packages/pay-together — one transfer for a family's packages. Each package keeps its
     * own bill, paid in full, with the same method, reference and picture on every one. The request
     * says what the screen showed as owed on each bill: if any of it changed meanwhile nothing is
     * recorded, so a stale screen can never mark a different amount.
     */
    public function payTogether(Request $request, BillPayments $payments): JsonResponse
    {
        Gate::authorize('invoice.mark_paid');

        $data = $request->validate([
            'bills' => ['required', 'array', 'min:1', 'max:50'],
            'bills.*.invoice_id' => ['required', 'uuid', 'distinct'],
            'bills.*.due_minor' => ['required', 'integer', 'min:1'],
            'payment_method' => ['required', 'string', Rule::in(BillPayments::METHODS)],
            'payment_reason' => ['nullable', 'string', 'max:1000'],
            'payment_reference' => ['nullable', 'string', 'max:255'],
            'payment_proof' => ['nullable', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:20480'],
        ]);

        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;
        if (Ledger::enabledFor($academyId)) {
            throw ValidationException::withMessages(['bills' => [
                'This academy records payments with receipts: collect from the family’s account. / هذه الأكاديمية تسجل المدفوعات بإيصالات: حصّل من حساب الأسرة.',
            ]]);
        }

        $owed = collect($data['bills'])->mapWithKeys(fn (array $b): array => [(string) $b['invoice_id'] => (int) $b['due_minor']]);
        $clean = static fn (?string $value): ?string => $value !== null && trim($value) !== '' ? trim($value) : null;
        $batch = (string) Str::uuid();
        $stored = [];

        try {
            $paid = DB::transaction(function () use ($request, $payments, $data, $ctx, $academyId, $owed, $clean, $batch, &$stored): array {
                $bills = DB::table('invoices')->whereIn('id', $owed->keys())->orderBy('id')->lockForUpdate()->get()->keyBy(fn ($b) => (string) $b->id);
                // Package bills of ONE family (or one student with no family on file), nothing else.
                $payers = DB::table('lesson_packages as p')->join('students as s', 's.id', '=', 'p.student_id')
                    ->whereIn('p.invoice_id', $owed->keys())
                    ->get(['p.invoice_id', DB::raw('coalesce(s.guardian_id, s.id) as payer')]);
                if ($payers->pluck('invoice_id')->unique()->count() !== $owed->count() || $payers->pluck('payer')->unique()->count() !== 1) {
                    throw ValidationException::withMessages(['bills' => ['Choose package bills of one family. / اختر فواتير باقات لأسرة واحدة.']]);
                }
                foreach ($owed as $invoiceId => $due) {
                    $bill = $bills[$invoiceId] ?? null;
                    if ($bill === null || ! in_array((string) $bill->status, ['OPEN', 'CLOSED', 'PARTIALLY_PAID'], true)
                        || (int) $bill->total_minor - (int) $bill->amount_paid_minor !== $due) {
                        throw ValidationException::withMessages(['bills' => [
                            'One of these bills just changed. Refresh the page and try again. / إحدى هذه الفواتير تغيّرت للتو. حدّث الصفحة وحاول مرة أخرى.',
                        ]]);
                    }
                }

                $total = [];
                foreach ($owed as $invoiceId => $due) {
                    $proof = null;
                    if ($request->hasFile('payment_proof')) {
                        $stored[] = $proof = $payments->storeProof($request->file('payment_proof'), $academyId, $invoiceId);
                    }
                    $payments->receive($bills[$invoiceId], $due, [
                        'method' => (string) $data['payment_method'],
                        'reference' => $clean($data['payment_reference'] ?? null),
                        'reason' => $clean($data['payment_reason'] ?? null),
                        'proof_path' => $proof,
                    ], $ctx->userId, $ctx->role, ['family_payment_id' => $batch, 'family_payment_bills' => $owed->count()]);
                    $currency = trim((string) $bills[$invoiceId]->currency);
                    $total[$currency] = ($total[$currency] ?? 0) + $due;
                }

                return $total;
            });
        } catch (Throwable $e) {
            $payments->dropProofs($stored);
            throw $e;
        }

        return response()->json([
            'ok' => true,
            'count' => $owed->count(),
            'amounts' => collect($paid)->map(fn (int $minor, string $currency): array => ['currency' => $currency, 'amount_minor' => $minor])->values()->all(),
        ]);
    }

    /** GET /api/packages/bill-twins?invoice_ids[]= — bills that may hold the same money as these ({@see PackageBillTwins}). */
    public function twins(Request $request, PackageBillTwins $twins): JsonResponse
    {
        Gate::authorize('invoice.read');

        $ids = $request->validate([
            'invoice_ids' => ['required', 'array', 'min:1', 'max:50'],
            'invoice_ids.*' => ['uuid'],
        ])['invoice_ids'];

        $mayLink = Gate::allows('package.manage');

        return response()->json(['twins' => array_map(
            fn (array $twin): array => ['can_link' => $twin['can_link'] && $mayLink] + $twin,
            $twins->forBills(array_values(array_unique($ids))),
        )]);
    }

    /** POST /api/packages/{id}/link-bill — this hand-made bill is the package's money ({@see LessonPackages::linkHandMadeBill()}). */
    public function linkBill(Request $request, string $id, LessonPackages $packages): JsonResponse
    {
        Gate::authorize('package.manage');

        $invoiceId = (string) $request->validate(['invoice_id' => ['required', 'uuid']])['invoice_id'];
        $ctx = app(AuthContext::class);
        $packages->linkHandMadeBill($id, $invoiceId, $ctx->userId, $ctx->role);

        $bill = DB::table('invoices')->where('id', $invoiceId)->first(['total_minor', 'amount_paid_minor']);

        return response()->json(['ok' => true, 'invoice_id' => $invoiceId, 'paid' => (int) $bill->amount_paid_minor >= (int) $bill->total_minor]);
    }
}
