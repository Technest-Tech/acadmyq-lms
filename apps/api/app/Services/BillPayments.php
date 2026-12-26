<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Audit;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Money recorded straight on a bill — the classic way, for an academy that keeps no receipts
 * ({@see Ledger} is the other one). Money ADDS to what the bill already holds: a family that paid
 * 400 and then 600 has paid 1,000. And a payment recorded by mistake can be taken back.
 */
final class BillPayments
{
    /** What the desk can record by hand. A card payment (GATEWAY) is the gateway's own word. */
    public const METHODS = ['CASH', 'BANK_TRANSFER', 'OTHER'];

    private const UNPAID = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /**
     * Can the payment on this bill be taken back here? Only one the desk recorded by hand: a card
     * payment really happened, a receipt is voided as a receipt, a block paid from a prepayment is
     * handed back through the prepayment, and a package whose unused part was already settled has
     * had its money dealt with. `$alias` is the invoices table's alias.
     */
    public static function undoableSql(string $alias): string
    {
        return <<<SQL
            ({$alias}.status in ('PAID', 'PARTIALLY_PAID')
             and {$alias}.amount_paid_minor > 0
             and coalesce({$alias}.payment_method::text, '') <> 'GATEWAY'
             and not exists (select 1 from receipt_allocations ura where ura.invoice_id = {$alias}.id)
             and not exists (select 1 from lesson_packages ulp where ulp.invoice_id = {$alias}.id
                   and (ulp.prepayment_id is not null or coalesce(ulp.settlement, 'PENDING') <> 'PENDING')))
            SQL;
    }

    /**
     * Record money received on a bill already locked by the caller's transaction. It may not be more
     * than what is left: the extra used to be dropped without a word.
     *
     * @param  array{method: string, reference?: ?string, reason?: ?string, proof_path?: ?string}  $payment
     * @param  array<string, mixed>  $audit  what else the audit row should say
     * @return array{status: string, amount_paid_minor: int}
     */
    public function receive(object $bill, int $amountMinor, array $payment, ?string $actorUserId, ?string $actorRole, array $audit = []): array
    {
        if (! in_array((string) $bill->status, self::UNPAID, true)) {
            throw ValidationException::withMessages(['invoice' => ['This bill is already paid. / هذه الفاتورة مدفوعة بالفعل.']]);
        }

        $already = (int) $bill->amount_paid_minor;
        $left = (int) $bill->total_minor - $already;
        if ($amountMinor > $left) {
            $text = number_format($left / 100, 2).' '.trim((string) $bill->currency);
            throw ValidationException::withMessages(['received_minor' => [
                "Only {$text} is left on this bill. / المتبقي على هذه الفاتورة {$text} فقط.",
            ]]);
        }

        return $this->write($bill, $already + $amountMinor, $payment, $actorUserId, $actorRole, $audit + ['received_minor' => $amountMinor]);
    }

    /**
     * Set what the bill has been paid in all (`amount_paid_minor` as the older clients send it).
     * A later part payment keeps the earlier one's reference, note and proof unless it brings its own.
     *
     * @param  array{method: string, reference?: ?string, reason?: ?string, proof_path?: ?string}  $payment
     * @param  array<string, mixed>  $audit
     * @return array{status: string, amount_paid_minor: int}
     */
    public function write(object $bill, int $paidMinor, array $payment, ?string $actorUserId, ?string $actorRole, array $audit = []): array
    {
        $total = (int) $bill->total_minor;
        $full = $paidMinor >= $total;
        $paid = $full ? $total : $paidMinor;
        $reference = $payment['reference'] ?? $bill->payment_reference;
        $proof = $payment['proof_path'] ?? $bill->payment_proof_path;

        DB::table('invoices')->where('id', $bill->id)->update([
            'status' => $full ? 'PAID' : 'PARTIALLY_PAID',
            'amount_paid_minor' => $paid,
            'payment_method' => $payment['method'],
            'payment_reason' => $payment['reason'] ?? $bill->payment_reason,
            'payment_reference' => $reference,
            'payment_proof_path' => $proof,
            'updated_at' => now(),
        ] + ($full ? ['paid_at' => now()] : []));

        Audit::log('invoice.marked_paid', 'invoice', (string) $bill->id, (string) $bill->academy_id, $actorUserId, $actorRole,
            after: [
                'status' => $full ? 'PAID' : 'PARTIALLY_PAID',
                'payment_method' => $payment['method'],
                'amount_paid_minor' => $paid,
                'payment_reference' => $reference,
                'has_payment_proof' => $proof !== null,
            ] + $audit,
            before: [
                'status' => (string) $bill->status,
                'amount_paid_minor' => (int) $bill->amount_paid_minor,
                'payment_reference' => $bill->payment_reference,
                'payment_proof_path' => $bill->payment_proof_path,
            ]);

        return ['status' => $full ? 'PAID' : 'PARTIALLY_PAID', 'amount_paid_minor' => $paid];
    }

    /**
     * Take back the payment recorded on a bill: everything recorded on it, so the bill owes its whole
     * total again and the desk enters the right payment. What it was stays in the audit log, with why.
     *
     * @return array{status: string, undone_minor: int}
     */
    public function undo(string $invoiceId, string $reason, ?string $actorUserId, ?string $actorRole): array
    {
        return DB::transaction(function () use ($invoiceId, $reason, $actorUserId, $actorRole): array {
            $bill = DB::table('invoices')->where('id', $invoiceId)->lockForUpdate()->first();
            if ($bill === null) {
                abort(404, 'Invoice not found.');
            }
            $undoable = ! Ledger::enabledFor((string) $bill->academy_id)
                && DB::table('invoices as inv')->where('inv.id', $invoiceId)->whereRaw(self::undoableSql('inv'))->exists();
            if (! $undoable) {
                throw ValidationException::withMessages(['payment' => [$this->whyNot($bill)]]);
            }

            // Shut with its month: it goes back to waiting for payment. Never shut: it is open again.
            $status = $bill->closed_at !== null ? 'CLOSED' : 'OPEN';
            DB::table('invoices')->where('id', $invoiceId)->update([
                'status' => $status,
                'amount_paid_minor' => 0,
                'paid_at' => null,
                'payment_method' => null,
                'payment_reason' => null,
                'payment_reference' => null,
                'payment_proof_path' => null,
                'updated_at' => now(),
            ]);

            Audit::log('invoice.payment_undone', 'invoice', $invoiceId, (string) $bill->academy_id, $actorUserId, $actorRole,
                after: ['status' => $status, 'amount_paid_minor' => 0, 'reason' => $reason],
                before: [
                    'status' => (string) $bill->status,
                    'amount_paid_minor' => (int) $bill->amount_paid_minor,
                    'paid_at' => $bill->paid_at,
                    'payment_method' => $bill->payment_method,
                    'payment_reference' => $bill->payment_reference,
                    'payment_reason' => $bill->payment_reason,
                    'payment_proof_path' => $bill->payment_proof_path,
                ]);

            return ['status' => $status, 'undone_minor' => (int) $bill->amount_paid_minor];
        });
    }

    /** Store a transfer's picture for one bill; each bill keeps its own copy. */
    public function storeProof(UploadedFile $proof, string $academyId, string $invoiceId): string
    {
        $path = $proof->storeAs(
            "invoice-payment-proofs/{$academyId}/{$invoiceId}",
            Str::uuid().'.'.strtolower((string) ($proof->extension() ?: 'jpg')),
            'local',
        );
        if (! is_string($path) || $path === '') {
            abort(500, 'Payment proof could not be stored.');
        }

        return $path;
    }

    /** @param  list<string>  $paths  pictures stored for a payment that was then refused */
    public function dropProofs(array $paths): void
    {
        if ($paths !== []) {
            Storage::disk('local')->delete($paths);
        }
    }

    private function whyNot(object $bill): string
    {
        if (Ledger::enabledFor((string) $bill->academy_id)
            || DB::table('receipt_allocations')->where('invoice_id', $bill->id)->exists()) {
            return 'This payment has a receipt: void the receipt instead. / هذه الدفعة لها إيصال: ألغِ الإيصال نفسه.';
        }
        if ((int) $bill->amount_paid_minor <= 0 || ! in_array((string) $bill->status, ['PAID', 'PARTIALLY_PAID'], true)) {
            return 'There is no payment on this bill to take back. / لا توجد دفعة مسجلة على هذه الفاتورة.';
        }
        if ((string) $bill->payment_method === 'GATEWAY') {
            return 'This bill was paid online by card: the money really came in, so it cannot be taken back here. / هذه الفاتورة دُفعت أونلاين بالبطاقة، والمبلغ وصل فعلًا، فلا يمكن التراجع عنها من هنا.';
        }

        return 'This package was paid in advance or already settled. Take the prepayment back from the package itself. / هذه الباقة مدفوعة مقدمًا أو تمت تسويتها. تراجع عن الدفع المقدم من الباقة نفسها.';
    }
}
