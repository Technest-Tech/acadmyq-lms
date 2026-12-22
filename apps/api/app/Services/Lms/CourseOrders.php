<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\Audit;
use App\Support\Lms\Refusal;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The order state machine (docs/lms/10 §2) — the ONE place a `course_orders.status` is written.
 *
 * Two surfaces drive it: the learner site (place an order, attach a receipt, cancel) and the
 * client's sales dashboard (approve, reject, refund, cancel). Both go through here so the rules that
 * matter — an order grants access in the same transaction it becomes PAID, a rejection always
 * carries a reason, a refund pulls access unless the client says otherwise — cannot drift between
 * them.
 *
 * An order is over an ITEM, and there are two kinds (docs/lms/11): a COURSE, whose access is an
 * `enrollments` row, and a digital PRODUCT — a book or PDF — whose access is a
 * `product_entitlements` row. Everything between placing and deciding is identical, which is the
 * whole reason products reuse this class instead of growing a second sales desk: one queue, one
 * receipt inbox, one order-number sequence. Only {@see grantAccess} and {@see revokeAccess} branch.
 *
 * One learner, one item, ONE order that can still become a sale ({@see LIVE_STATUSES}). Buying again
 * leads back to that order, a rejected one included, and a second is opened only after the first is
 * closed. Orders that already sit side by side in a database (written before that rule) are refused
 * in words wherever they would collide: {@see assertTakesReceipt}, {@see approve}.
 *
 * Everything runs under the caller's tenant context: RLS is the backstop on every write, and the
 * learner routes reach this class inside ResolveAcademyContext's transaction, so the row locks below
 * are real locks and not a best-effort read.
 */
final class CourseOrders
{
    /** Open = the learner still has something to do, or we do. */
    public const OPEN_STATUSES = ['AWAITING_PAYMENT', 'UNDER_REVIEW'];

    /** What an order can be over. The DB enforces the same set plus "exactly one id is set". */
    public const ITEM_TYPES = ['COURSE', 'PRODUCT'];

    /** Staff-side notification types (the shared `notifications` table, category LMS_SALES). */
    private const STAFF_ORDER_PLACED = 'LMS_ORDER_PLACED';

    private const STAFF_RECEIPT_UPLOADED = 'LMS_RECEIPT_UPLOADED';

    /**
     * Not open, but not over either: a rejected order takes a new receipt, and the client can still
     * approve it as it stands. Until it is paid or the buyer gives up, it can become a sale.
     */
    private const REVIVABLE_STATUSES = ['REJECTED'];

    /** Every status from which an order can still become a sale: at most one such order per learner and item. */
    public const LIVE_STATUSES = [...self::OPEN_STATUSES, ...self::REVIVABLE_STATUSES];

    // ── The selling currency ────────────────────────────────────────────────────────────────────

    /**
     * Refuse a change of the academy's currency that would mislabel money (docs/lms/14 A07).
     *
     * An order carries the price AND the currency it was placed in, so it is never rewritten. What a
     * change would break is everything around it: course prices are bare numbers that would be
     * re-denominated, and the sales totals add orders up under the academy's one currency. So the
     * currency is fixed once a sale exists, and while any order could still become one.
     *
     * Every surface a CLIENT can change `academies.default_currency` from calls this BEFORE its first
     * write. The Super Admin's own academy edit does not: it is the "contact support" way out the
     * messages below point to. Filtered by academy explicitly, because a Super Admin's session sees
     * every tenant.
     */
    public static function assertCurrencyMayChange(string $academyId, string $current): void
    {
        $orders = fn () => DB::table('course_orders')->where('academy_id', $academyId);

        if ($orders()->whereIn('status', ['PAID', 'REFUNDED'])->exists()) {
            abort(response()->json([
                'code' => 'currency_has_sales',
                'message' => 'This academy has already sold courses in '.$current.'. Contact support to change the currency.',
            ], 422));
        }
        if ($orders()->whereIn('status', [...self::OPEN_STATUSES, ...self::REVIVABLE_STATUSES])->exists()) {
            abort(response()->json([
                'code' => 'currency_has_open_orders',
                'message' => 'Some orders in '.$current.' are still awaiting payment, under review or rejected. Settle them before changing the currency, or contact support.',
            ], 422));
        }
    }

    // ── Placing an order ────────────────────────────────────────────────────────────────────────

    /**
     * Create (or return) the learner's order for a course or a digital product.
     *
     * Idempotent by design: a double-click, a back-button, or two tabs all land on the SAME order
     * rather than minting duplicates. So does buying again after a rejection: the rejected order
     * still takes a new receipt, and a second order beside it is how one purchase came to be paid
     * for, approved and refunded twice. A fresh order starts only once the old one is closed.
     *
     * Two requests at the same moment wait for each other at {@see lockPair}, so the second finds
     * what the first wrote. The partial unique indexes `course_orders_one_open_course_idx` /
     * `…_product_idx` stay as the database's half of the promise: a duplicate they catch (a request
     * that never took the lock) is answered with the order that won, not with an error.
     *
     * @param  object  $item  the courses / digital_products row (id, title, slug, price_minor)
     * @param  object  $learner  the learners row / model (id, full_name, email, phone)
     *                           A coupon is taken under its own lock, after the pair's, and what it takes off is written on the
     *                           order: changing or deleting the coupon later leaves the order as it is. A coupon that covers the
     *                           whole price leaves nothing to pay, so the order is born PAID and the course opens with it.
     * @param  'COURSE'|'PRODUCT'  $itemType  which table $item came from
     * @param  ?string  $couponCode  a course only: coupons are for courses
     * @return object the course_orders row
     */
    public function place(
        string $academyId,
        object $item,
        object $learner,
        string $currency,
        ?string $paymentMethodId = null,
        string $itemType = 'COURSE',
        ?string $couponCode = null,
    ): object {
        $learnerId = (string) ($learner->id ?? $learner->getKey());
        $itemId = (string) $item->id;

        $this->lockPair($learnerId, $itemId);

        $couponCode = $itemType === 'COURSE' ? Coupons::normalise($couponCode) : '';

        $existing = $this->liveOrder($learnerId, $itemType, $itemId);
        if ($existing !== null) {
            $this->assertSameCoupon($existing, $couponCode);

            return $this->resume($existing, $paymentMethodId);
        }

        $coupon = $couponCode === '' ? null : Coupons::take($academyId, $item, $learnerId, $couponCode);
        if ($coupon !== null && $coupon['total_minor'] === 0) {
            $this->assertMayOpenFree($learnerId, $itemId);
        }

        try {
            // Its own savepoint: a unique violation aborts the PostgreSQL transaction it happens in,
            // and the request still has an answer to give. The order number goes back with it.
            $id = DB::transaction(function () use ($academyId, $item, $learner, $learnerId, $currency, $paymentMethodId, $itemType, $coupon): string {
                $id = (string) Str::uuid();
                $number = (string) DB::selectOne(
                    'select app.next_course_order_number(?) as n',
                    [$academyId],
                )->n;

                // No explicit choice ⇒ the client's first live account. The checkout screen preselects
                // the same one, and an order with no method attached would strand the buyer at upload
                // time.
                $method = $paymentMethodId === null
                    ? $this->defaultMethod()
                    : DB::table('lms_payment_methods')
                        ->where('id', $paymentMethodId)->where('is_active', true)->first(['id', 'type']);

                DB::table('course_orders')->insert([
                    'id' => $id,
                    'academy_id' => $academyId,
                    'order_number' => $number,
                    'learner_id' => $learnerId,
                    'item_type' => $itemType,
                    // Exactly one of these is non-null; the DB's course_orders_item_chk says the same thing.
                    'course_id' => $itemType === 'COURSE' ? $item->id : null,
                    'product_id' => $itemType === 'PRODUCT' ? $item->id : null,
                    // What is due. What it was before the coupon stays beside it.
                    'price_minor' => $coupon['total_minor'] ?? (int) $item->price_minor,
                    'list_price_minor' => (int) $item->price_minor,
                    'discount_minor' => $coupon['discount_minor'] ?? 0,
                    'coupon_id' => $coupon['id'] ?? null,
                    'coupon_code' => $coupon['code'] ?? null,
                    'currency' => $currency,
                    'status' => 'AWAITING_PAYMENT',
                    'channel' => 'MANUAL',
                    'payment_method_id' => $method?->id,
                    'payment_method_type' => $method?->type,
                    'buyer_name' => $learner->full_name ?? null,
                    'buyer_email' => $learner->email ?? null,
                    'buyer_phone' => $learner->phone ?? null,
                    'terms_accepted_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                return $id;
            });
        } catch (UniqueConstraintViolationException $e) {
            $existing = $this->liveOrder($learnerId, $itemType, $itemId);
            if ($existing === null) {
                throw $e;
            }

            return $this->resume($existing, $paymentMethodId);
        }

        $order = $this->find($id);
        if ($coupon !== null && $coupon['total_minor'] === 0) {
            return $this->openFree($academyId, $order);
        }

        $item = $this->item($order);
        $this->notifyStaff($academyId, self::STAFF_ORDER_PLACED, $order, $item);
        $this->messageLearner($academyId, $order, $item, 'ORDER_PLACED');

        return $order;
    }

    /**
     * "Buy" leads back to the order already there, at the price it was made at. Someone who typed a
     * coupon must not be walked into a dearer order without a word: they are told which order to
     * cancel first.
     */
    private function assertSameCoupon(object $existing, string $couponCode): void
    {
        if ($couponCode !== '' && $couponCode !== (string) $existing->coupon_code) {
            Refusal::field('coupon_code', 'coupon_order_open',
                'You already have order '.$existing->order_number.' for this course. Cancel it to use a coupon.',
                ['order_number' => (string) $existing->order_number]);
        }
    }

    /**
     * A full coupon opens the course with nobody's approval, so it must not undo a decision the desk
     * made: access it took back stays taken back, as with a free course
     * (RedemptionController::enrollFree).
     */
    private function assertMayOpenFree(string $learnerId, string $courseId): void
    {
        $revoked = DB::table('enrollments')
            ->where('learner_id', $learnerId)
            ->where('course_id', $courseId)
            ->where('status', '!=', 'ACTIVE')
            ->exists();
        if ($revoked) {
            Refusal::because('access_revoked', 'Your access to this course was revoked.', 403);
        }
    }

    /** Settle an order a coupon covered in full: nothing to transfer, nothing to review, the course opens. */
    private function openFree(string $academyId, object $order): object
    {
        DB::table('course_orders')->where('id', $order->id)->update([
            'status' => 'PAID',
            'confirmed_at' => now(),
            // No money is sent anywhere, so no receiving account belongs on it.
            'payment_method_id' => null,
            'payment_method_type' => null,
            'updated_at' => now(),
        ]);
        $this->grantAccess($academyId, $order, (string) $order->id);

        $order = $this->find((string) $order->id);
        $item = $this->item($order);
        $this->notifyStaff($academyId, self::STAFF_ORDER_PLACED, $order, $item);
        $this->notifyLearner($academyId, $order, $item, 'ORDER_APPROVED');
        Audit::log('course_order.coupon_free', 'course_order', (string) $order->id, $academyId, null, 'LEARNER',
            after: ['status' => 'PAID', 'coupon' => $order->coupon_code, 'discount_minor' => (int) $order->discount_minor]);

        return $order;
    }

    /** A coupon covered the whole price: there was nothing to pay. */
    private function coveredByCoupon(object $order): bool
    {
        return $order->coupon_code !== null && (int) $order->price_minor === 0;
    }

    /** Hand back an order the learner already has, on the receiving account they just picked. */
    private function resume(object $order, ?string $paymentMethodId): object
    {
        if ($paymentMethodId !== null && in_array($order->status, ['AWAITING_PAYMENT', 'REJECTED'], true)) {
            $this->setMethod($order, $paymentMethodId);

            return $this->find((string) $order->id);
        }

        return $order;
    }

    /**
     * The learner's order for an item that can still become a sale, or null: the open one first,
     * otherwise the latest rejected one. What "buy" returns to and what the checkout offers to
     * continue.
     *
     * @param  'COURSE'|'PRODUCT'  $itemType
     */
    public function liveOrder(string $learnerId, string $itemType, string $itemId): ?object
    {
        return DB::table('course_orders')
            ->where('learner_id', $learnerId)
            ->where($this->itemColumn($itemType), $itemId)
            ->whereIn('status', self::LIVE_STATUSES)
            ->orderByRaw("case when status = 'REJECTED' then 1 else 0 end")
            ->orderByDesc('created_at')
            ->first();
    }

    /**
     * The order a learner should use INSTEAD of this one, or null when this one is theirs to finish.
     *
     * Only orders written before "one live order per learner and item" can have one: a paid order
     * for the same item (it is bought, nothing is left to pay), or, for a rejected order, the newer
     * open order that took its place.
     */
    public function replacedBy(object $order): ?object
    {
        if (! in_array($order->status, self::LIVE_STATUSES, true)) {
            return null;
        }

        $paid = $this->paidSibling($order);
        if ($paid !== null || $order->status !== 'REJECTED') {
            return $paid;
        }

        return $this->siblings($order)->whereIn('status', self::OPEN_STATUSES)->orderByDesc('created_at')->first();
    }

    /** The same learner's OTHER orders for the same item. */
    private function siblings(object $order): Builder
    {
        [$column, $itemId] = $this->pair($order);

        return DB::table('course_orders')
            ->where('learner_id', $order->learner_id)
            ->where($column, $itemId)
            ->where('id', '!=', $order->id);
    }

    /** Another PAID order by the same learner for the same item, or null. */
    private function paidSibling(object $order): ?object
    {
        return $this->siblings($order)->where('status', 'PAID')->orderByDesc('confirmed_at')->first();
    }

    /**
     * Which column holds this order's item, and the item's id.
     *
     * @return array{0: string, 1: string}
     */
    private function pair(object $order): array
    {
        return (string) ($order->item_type ?? 'COURSE') === 'PRODUCT'
            ? ['product_id', (string) $order->product_id]
            : ['course_id', (string) $order->course_id];
    }

    /**
     * One request at a time per learner and item, until the caller's transaction ends.
     *
     * Every decision below reads the pair's other orders before it writes: is one already live, is
     * one already paid, does another still hold the access. Row locks cannot guard that (the row
     * that matters may not exist yet, or belongs to the other request), so the pair itself is
     * locked. Taken BEFORE any row lock, always, so two requests cannot hold each other's rows.
     */
    private function lockPair(string $learnerId, string $itemId): void
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["lms:order:$learnerId:$itemId"]);
    }

    /** Which `course_orders` column holds this item type's id. */
    private function itemColumn(string $itemType): string
    {
        return $itemType === 'PRODUCT' ? 'product_id' : 'course_id';
    }

    /** The client's first live receiving account, or null when they have none. */
    private function defaultMethod(): ?object
    {
        return DB::table('lms_payment_methods')
            ->where('is_active', true)
            ->orderBy('position')
            ->orderBy('type')
            ->first(['id', 'type']);
    }

    /** Point an AWAITING_PAYMENT order at a (still active) receiving account. */
    public function setMethod(object $order, string $paymentMethodId): void
    {
        $method = DB::table('lms_payment_methods')
            ->where('id', $paymentMethodId)
            ->where('is_active', true)
            ->first(['id', 'type']);

        if ($method === null) {
            Refusal::because('payment_method_unavailable', 'That payment method is not available.');
        }

        DB::table('course_orders')->where('id', $order->id)->update([
            'payment_method_id' => $method->id,
            'payment_method_type' => $method->type,
            'updated_at' => now(),
        ]);
    }

    // ── The learner attaches proof ──────────────────────────────────────────────────────────────

    /**
     * Refuse a receipt this order cannot take, before anything is stored: an order that is over, or
     * one that another order for the same item has overtaken ({@see replacedBy}).
     *
     * The second kind only exists in databases written before "one live order per learner and
     * item". Reopening a rejected order beside a newer open one would break the unique index (it
     * used to answer 500), and a receipt for an item that is already paid is money sent twice. Both
     * are answered with the number of the order to go to, so the site can link to it.
     */
    public function assertTakesReceipt(object $order): void
    {
        if (! in_array($order->status, self::LIVE_STATUSES, true)) {
            Refusal::because('order_closed', 'This order can no longer accept a payment receipt.');
        }

        $other = $this->replacedBy($order);
        if ($other !== null) {
            $this->refuseReplaced($other);
        }
    }

    private function refuseReplaced(object $other): never
    {
        $paid = $other->status === 'PAID';

        abort(response()->json([
            'code' => $paid ? 'item_already_paid' : 'order_replaced',
            'message' => $paid
                ? 'This item is already paid for in order '.$other->order_number.'.'
                : 'You have a newer order for this item: '.$other->order_number.'. Continue with that one.',
            'order_number' => (string) $other->order_number,
        ], 409));
    }

    /**
     * Record a transfer receipt and move the order into review.
     *
     * A REJECTED order accepts a new receipt: a blurry screenshot must not cost someone the sale
     * (docs/lms/10 §2). Old receipts are kept, so the review history survives.
     *
     * @param  array<string,mixed>  $data  sender_name, sender_reference, amount_minor, paid_at, note
     */
    public function attachReceipt(string $academyId, object $order, string $filePath, array $data): string
    {
        $this->lockPair((string) $order->learner_id, $this->pair($order)[1]);
        // Re-read under the lock: the caller's copy may predate a decision made a moment ago.
        $order = $this->lock((string) $order->id);
        $this->assertTakesReceipt($order);

        $methodId = $data['method_id'] ?? $order->payment_method_id;
        $method = $methodId === null ? null : DB::table('lms_payment_methods')
            ->where('id', $methodId)->first(['id', 'type']);
        // An order placed before the client configured anything, or against a method since deleted,
        // still has to be able to receive proof — fall back rather than refuse the buyer's receipt.
        $method ??= $this->defaultMethod();
        if ($method === null) {
            Refusal::because('no_payment_method', 'This site is not accepting payments right now.');
        }

        $receiptId = (string) Str::uuid();

        try {
            // The receipt and the status move together, in a savepoint the unique index can undo.
            DB::transaction(function () use ($academyId, $order, $filePath, $data, $method, $receiptId): void {
                DB::table('course_order_receipts')->insert([
                    'id' => $receiptId,
                    'academy_id' => $academyId,
                    'order_id' => $order->id,
                    'method_id' => $method->id,
                    'method_type' => $method->type,
                    'file_path' => $filePath,
                    'sender_name' => $data['sender_name'] ?? null,
                    'sender_reference' => $data['sender_reference'] ?? null,
                    'amount_minor' => $data['amount_minor'] ?? null,
                    'paid_at' => $data['paid_at'] ?? null,
                    'note' => $data['note'] ?? null,
                    'review_status' => 'PENDING',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('course_orders')->where('id', $order->id)->update([
                    'status' => 'UNDER_REVIEW',
                    'payment_method_id' => $method->id,
                    'payment_method_type' => $method->type,
                    'submitted_at' => now(),
                    'rejection_reason' => null,
                    'updated_at' => now(),
                ]);
            });
        } catch (UniqueConstraintViolationException $e) {
            // An open order this request could not see (written without the lock) holds the pair.
            $other = $this->siblings($order)->whereIn('status', self::OPEN_STATUSES)->first();
            if ($other === null) {
                throw $e;
            }
            $this->refuseReplaced($other);
        }

        $order = $this->find((string) $order->id);
        $item = $this->item($order);

        $this->notifyStaff($academyId, self::STAFF_RECEIPT_UPLOADED, $order, $item);
        $this->notifyLearner($academyId, $order, $item, 'RECEIPT_RECEIVED');

        return $receiptId;
    }

    // ── The client decides ──────────────────────────────────────────────────────────────────────

    /**
     * Approve the order: it becomes PAID and the learner is enrolled — in ONE transaction, so there
     * is never a moment where a paid order has no access.
     *
     * `AWAITING_PAYMENT` is approvable too: cash in hand at the office is a real way to be paid, and
     * forcing the client to fake a receipt upload to record it would be theatre.
     *
     * Refused with `duplicate_paid_order` while another order by the same learner for the same item
     * is PAID. A learner who already holds the item another way (a code, a free join, staff) can
     * still be approved: that is a first payment, and it is recorded.
     */
    public function approve(string $academyId, string $orderId, ?string $userId, ?string $role, ?string $note = null): object
    {
        $seen = $this->find($orderId);

        return DB::transaction(function () use ($academyId, $orderId, $userId, $role, $note, $seen): object {
            $this->lockPair((string) $seen->learner_id, $this->pair($seen)[1]);
            $order = $this->lock($orderId);

            if ($order->status === 'PAID') {
                return $order;
            }
            if (! in_array($order->status, self::LIVE_STATUSES, true)) {
                Refusal::because('order_not_approvable', 'Only an open or rejected order can be approved.');
            }

            // One purchase, one sale. A second order for an item this learner has already paid for
            // (two orders side by side, from before buying again led back to the first) would add the
            // price to the sales total a second time, so the desk is told instead: close this order,
            // or refund the paid one first. Checked before the first write.
            $paid = $this->paidSibling($order);
            if ($paid !== null) {
                abort(response()->json([
                    'code' => 'duplicate_paid_order',
                    'message' => 'This learner has already paid for this item in order '.$paid->order_number
                        .'. Cancel this order, or refund that one first.',
                    'order_number' => (string) $paid->order_number,
                ], 409));
            }

            DB::table('course_orders')->where('id', $orderId)->update([
                'status' => 'PAID',
                'confirmed_at' => now(),
                'decided_by' => $userId,
                'rejection_reason' => null,
                'staff_note' => $note ?? $order->staff_note,
                'updated_at' => now(),
            ]);

            DB::table('course_order_receipts')
                ->where('order_id', $orderId)
                ->where('review_status', 'PENDING')
                ->update([
                    'review_status' => 'APPROVED',
                    'reviewed_by' => $userId,
                    'reviewed_at' => now(),
                    'updated_at' => now(),
                ]);

            // Access IS the product being sold, so it lands inside the same transaction.
            $this->grantAccess($academyId, $order, $orderId);

            $fresh = $this->find($orderId);
            $item = $this->item($fresh);

            $this->notifyLearner($academyId, $fresh, $item, 'ORDER_APPROVED');
            Audit::log('course_order.approve', 'course_order', $orderId, $academyId, $userId, $role,
                after: [
                    'status' => 'PAID',
                    'price_minor' => (int) $order->price_minor,
                    'item_type' => $item['type'],
                ],
                before: ['status' => $order->status]);

            return $fresh;
        });
    }

    /** Reject the receipt. The reason is mandatory and is shown to the learner verbatim. */
    public function reject(string $academyId, string $orderId, string $reason, ?string $userId, ?string $role): object
    {
        return DB::transaction(function () use ($academyId, $orderId, $reason, $userId, $role): object {
            $order = $this->lock($orderId);

            if (! in_array($order->status, ['AWAITING_PAYMENT', 'UNDER_REVIEW'], true)) {
                Refusal::because('order_not_rejectable', 'Only an order awaiting payment or under review can be rejected.');
            }

            DB::table('course_orders')->where('id', $orderId)->update([
                'status' => 'REJECTED',
                'rejection_reason' => $reason,
                'decided_by' => $userId,
                'updated_at' => now(),
            ]);

            DB::table('course_order_receipts')
                ->where('order_id', $orderId)
                ->where('review_status', 'PENDING')
                ->update([
                    'review_status' => 'REJECTED',
                    'rejection_reason' => $reason,
                    'reviewed_by' => $userId,
                    'reviewed_at' => now(),
                    'updated_at' => now(),
                ]);

            $fresh = $this->find($orderId);

            $this->notifyLearner($academyId, $fresh, $this->item($fresh), 'ORDER_REJECTED', $reason);
            Audit::log('course_order.reject', 'course_order', $orderId, $academyId, $userId, $role,
                after: ['status' => 'REJECTED', 'reason' => $reason],
                before: ['status' => $order->status]);

            return $fresh;
        });
    }

    /**
     * Refund a PAID order. Access is pulled by default — a refund that leaves the course watchable
     * is a giveaway — but `$keepAccess` covers the goodwill case the client explicitly chooses.
     *
     * Pulled means: what THIS order gave. A learner who still holds the item another way keeps it
     * ({@see revokeAccess}), and the returned row says so in `refund_access`, so the desk is told
     * rather than left to find out: `['kept' => bool, 'because' => null|'requested'|
     * 'other_paid_order'|'code'|'other_access']`.
     */
    public function refund(
        string $academyId,
        string $orderId,
        ?string $reason,
        bool $keepAccess,
        ?string $userId,
        ?string $role,
    ): object {
        $seen = $this->find($orderId);

        return DB::transaction(function () use ($academyId, $orderId, $reason, $keepAccess, $userId, $role, $seen): object {
            $this->lockPair((string) $seen->learner_id, $this->pair($seen)[1]);
            $order = $this->lock($orderId);

            if ($order->status !== 'PAID') {
                Refusal::because('order_not_refundable', 'Only a paid order can be refunded.');
            }

            DB::table('course_orders')->where('id', $orderId)->update([
                'status' => 'REFUNDED',
                'refunded_at' => now(),
                'refund_reason' => $reason,
                'decided_by' => $userId,
                'updated_at' => now(),
            ]);

            $access = $keepAccess
                ? ['kept' => true, 'because' => 'requested']
                : $this->revokeAccess($order);

            $fresh = $this->find($orderId);

            $this->notifyLearner($academyId, $fresh, $this->item($fresh), 'ORDER_REFUNDED', $reason);
            Audit::log('course_order.refund', 'course_order', $orderId, $academyId, $userId, $role,
                after: [
                    'status' => 'REFUNDED',
                    'kept_access' => $access['kept'],
                    'kept_because' => $access['because'],
                    'reason' => $reason,
                ],
                before: ['status' => 'PAID']);

            $fresh->refund_access = $access;

            return $fresh;
        });
    }

    /** Cancel an open order — the learner's own out, or a staff cleanup of a stale unpaid order. */
    public function cancel(string $academyId, string $orderId, ?string $userId, ?string $role, bool $byLearner = false): object
    {
        return DB::transaction(function () use ($academyId, $orderId, $userId, $role, $byLearner): object {
            $order = $this->lock($orderId);

            // A rejected order is not open, but it is not over either (REVIVABLE_STATUSES): closing
            // it out is the only way a client can settle it without taking the money.
            if (! in_array($order->status, [...self::OPEN_STATUSES, ...self::REVIVABLE_STATUSES], true)) {
                Refusal::because('order_not_cancellable', 'Only an open or rejected order can be cancelled.');
            }

            DB::table('course_orders')->where('id', $orderId)->update([
                'status' => 'CANCELLED',
                'decided_by' => $byLearner ? null : $userId,
                'updated_at' => now(),
            ]);

            // Its undecided receipts close with it: nobody is going to review them. REJECTED is the
            // one of the three states that says "not accepted"; with no reason, because no one gave
            // one, which is how a screen tells it from a refusal (a refusal always has a reason).
            DB::table('course_order_receipts')
                ->where('academy_id', $academyId)
                ->where('order_id', $orderId)
                ->where('review_status', 'PENDING')
                ->update([
                    'review_status' => 'REJECTED',
                    'reviewed_by' => $byLearner ? null : $userId,
                    'reviewed_at' => now(),
                    'updated_at' => now(),
                ]);

            Audit::log('course_order.cancel', 'course_order', $orderId, $academyId, $userId, $role,
                after: ['status' => 'CANCELLED', 'by' => $byLearner ? 'learner' : 'staff'],
                before: ['status' => $order->status]);

            return $this->find($orderId);
        });
    }

    // ── Reads ───────────────────────────────────────────────────────────────────────────────────

    /** The order row, or 404. RLS already scopes it to the academy. */
    public function find(string $orderId): object
    {
        $order = DB::table('course_orders')->where('id', $orderId)->first();
        if ($order === null) {
            abort(404, 'Order not found.');
        }

        return $order;
    }

    private function lock(string $orderId): object
    {
        $order = DB::table('course_orders')->where('id', $orderId)->lockForUpdate()->first();
        if ($order === null) {
            abort(404, 'Order not found.');
        }

        return $order;
    }

    /**
     * What this order is over, in the ONE shape every notification and audit line needs.
     *
     * Reading it back from the order (rather than being handed the row) is deliberate: the caller
     * should never have to remember which of the two id columns is populated, and a deleted course
     * or product still has to produce a printable order rather than a null-dereference.
     *
     * @return array{type: string, id: string, title: string, slug: string}
     */
    private function item(object $order): array
    {
        $type = (string) ($order->item_type ?? 'COURSE');
        $id = (string) ($type === 'PRODUCT' ? ($order->product_id ?? '') : ($order->course_id ?? ''));
        $table = $type === 'PRODUCT' ? 'digital_products' : 'courses';

        $row = $id === '' ? null : DB::table($table)->where('id', $id)->first(['title', 'slug']);

        return [
            'type' => $type,
            'id' => $id,
            'title' => (string) ($row->title ?? ''),
            'slug' => (string) ($row->slug ?? ''),
        ];
    }

    // ── Access (docs/lms/11) ────────────────────────────────────────────────────────────────────

    /**
     * Give the buyer what they paid for: a new access row, or a REVOKED one restored (re-buying
     * after a refund), with this order recorded as where it came from.
     *
     * A learner who is ALREADY in (a code, a free join, staff, an earlier order) keeps that row
     * exactly as it is. The access stands on its own, the order does not take it over, and that is
     * what lets a later refund of this order leave it alone ({@see revokeAccess}).
     */
    private function grantAccess(string $academyId, object $order, string $orderId): void
    {
        $isProduct = (string) ($order->item_type ?? 'COURSE') === 'PRODUCT';
        $table = $isProduct ? 'product_entitlements' : 'enrollments';
        [$column, $itemId] = $this->pair($order);

        $held = DB::table($table)
            ->where('learner_id', $order->learner_id)
            ->where($column, $itemId)
            ->lockForUpdate()
            ->first();

        if ($held !== null && $held->status === 'ACTIVE') {
            return;
        }

        $values = [
            'academy_id' => $academyId,
            'source_order_id' => $orderId,
            'status' => 'ACTIVE',
            ($isProduct ? 'granted_at' : 'enrolled_at') => now(),
        ];
        if (! $isProduct) {
            // A code that once opened this course was revoked with the row; the order is now the
            // only thing giving access, and a refund must be able to see that.
            $values['source_code_id'] = null;
        }

        if ($held === null) {
            if (! $isProduct) {
                // Never held, but a code they already used may have been waiting to open it. That
                // is a second source, and a refund of this order must leave it standing.
                $values['source_code_id'] = $this->waitingCode($academyId, (string) $order->learner_id, $itemId);
            }
            DB::table($table)->insert($values + ['learner_id' => $order->learner_id, $column => $itemId]);

            return;
        }

        DB::table($table)->where('id', $held->id)->update($values);
    }

    /**
     * A code this learner has used that covers the course and is still honoured for it, or null.
     *
     * Asked only for a course the learner has NEVER held: the code was used while the course was
     * not open yet, so it still owes it to them (RedemptionController::redeem). Once there is an
     * enrolment, active or removed, the code has nothing left to give.
     */
    private function waitingCode(string $academyId, string $learnerId, string $courseId): ?string
    {
        $id = DB::table('code_redemptions as r')
            ->join('access_codes as a', 'a.id', '=', 'r.code_id')
            ->join('access_code_courses as acc', 'acc.code_id', '=', 'a.id')
            ->join('courses as c', 'c.id', '=', 'acc.course_id')
            ->where('r.academy_id', $academyId)
            ->where('r.learner_id', $learnerId)
            ->where('c.id', $courseId)
            ->where('c.code_enabled', true)
            ->where('a.is_active', true)
            ->orderBy('r.redeemed_at')
            ->value('a.id');

        return $id === null ? null : (string) $id;
    }

    /**
     * Pull back, on a refund, what this order gave. REVOKED, not deleted: the history of who once
     * owned what survives.
     *
     * Access is left in place while the learner still holds the item another way:
     *  - `other_paid_order`: another PAID order for the same item, which now carries the access;
     *  - `code`: an access code the learner has used also covers the course;
     *  - `other_access`: the access was never this order's (a free join, staff, an earlier order),
     *    because the learner was already in when it was approved.
     *
     * @return array{kept: bool, because: ?string}
     */
    private function revokeAccess(object $order): array
    {
        $isProduct = (string) ($order->item_type ?? 'COURSE') === 'PRODUCT';
        $table = $isProduct ? 'product_entitlements' : 'enrollments';
        [$column, $itemId] = $this->pair($order);

        $held = DB::table($table)
            ->where('learner_id', $order->learner_id)
            ->where($column, $itemId)
            ->lockForUpdate()
            ->first();

        // Never granted, or already taken away: nothing here is this refund's to pull.
        if ($held === null || $held->status !== 'ACTIVE') {
            return ['kept' => false, 'because' => null];
        }

        $paid = $this->paidSibling($order);
        if ($paid !== null) {
            DB::table($table)->where('id', $held->id)->update(['source_order_id' => $paid->id]);

            return ['kept' => true, 'because' => 'other_paid_order'];
        }

        $fromCode = ! $isProduct && $held->source_code_id !== null;

        if ((string) ($held->source_order_id ?? '') !== (string) $order->id) {
            return ['kept' => true, 'because' => $fromCode ? 'code' : 'other_access'];
        }

        if ($fromCode) {
            DB::table($table)->where('id', $held->id)->update(['source_order_id' => null]);

            return ['kept' => true, 'because' => 'code'];
        }

        DB::table($table)->where('id', $held->id)->update(['status' => 'REVOKED']);

        return ['kept' => false, 'because' => null];
    }

    // ── Notifications (docs/lms/10 §5) ──────────────────────────────────────────────────────────

    /**
     * An owner-facing alert on the existing Notifications page. Deduped per (order, type) by
     * `notifications_subject_type_idx`, so a re-uploaded receipt UPDATES the existing row and clears
     * `read_at` — the alert resurfaces instead of being swallowed by the unique index.
     */
    private function notifyStaff(string $academyId, string $type, object $order, array $item): void
    {
        DB::table('notifications')->updateOrInsert(
            ['subject_id' => $order->id, 'type' => $type],
            [
                'academy_id' => $academyId,
                'category' => 'LMS_SALES',
                'audience_role' => 'ACADEMY_OWNER',
                'data' => json_encode([
                    'order_id' => (string) $order->id,
                    'order_number' => (string) $order->order_number,
                    'item_type' => $item['type'],
                    'item_title' => $item['title'],
                    // Kept under the original keys as well: the Notifications page (and any stored
                    // row written before books existed) reads `course_title`, and a book order that
                    // rendered as a blank line would be a silent regression.
                    'course_id' => $item['id'],
                    'course_title' => $item['title'],
                    'buyer_name' => $order->buyer_name,
                    'buyer_email' => $order->buyer_email,
                    'buyer_phone' => $order->buyer_phone,
                    'price_minor' => (int) $order->price_minor,
                    'currency' => (string) $order->currency,
                    'method' => $order->payment_method_type,
                ], JSON_UNESCAPED_UNICODE),
                'read_at' => null,
                'created_at' => now(),
            ],
        );

        // The same news by email, to the owner: the page above is only seen by someone who opens it.
        app(LmsMail::class)->owner(
            $academyId,
            match (true) {
                $type === self::STAFF_RECEIPT_UPLOADED => 'owner_receipt_uploaded',
                $this->coveredByCoupon($order) => 'owner_order_free',
                default => 'owner_order_placed',
            },
            [
                'order' => (string) $order->order_number,
                'item' => $item['title'],
                'buyer' => (string) ($order->buyer_name ?: $order->buyer_email),
            ],
            [
                'path' => '/lms/sales',
                'facts' => [
                    ['order', (string) $order->order_number],
                    ['item', $item['title']],
                    ['buyer', (string) $order->buyer_name],
                    ['email', (string) $order->buyer_email],
                    ['phone', (string) $order->buyer_phone],
                    ['coupon', (string) $order->coupon_code],
                ],
                'localized' => fn (string $locale): array => [
                    'facts' => [['amount', LmsMail::money((int) $order->price_minor, (string) $order->currency, $locale)]],
                ],
            ],
        );
    }

    /**
     * A learner-facing alert. The copy is stored, not keyed: the learner site has no session locale
     * at write time, and a bilingual client writes rejection reasons in whichever language they
     * speak — so the row carries the words and the site renders them as-is.
     */
    private function notifyLearner(
        string $academyId,
        object $order,
        array $item,
        string $type,
        ?string $reason = null,
    ): void {
        $isProduct = $item['type'] === 'PRODUCT';
        $title = match ($type) {
            'RECEIPT_RECEIVED' => 'We received your transfer receipt',
            // The one line where course and book genuinely differ: "unlocked" is what happens to a
            // course, "ready to download" is what happens to a book.
            'ORDER_APPROVED' => $isProduct
                ? 'Your download is ready'
                : 'Your course is now unlocked',
            'ORDER_REJECTED' => 'We could not confirm your payment',
            'ORDER_REFUNDED' => 'Your order was refunded',
            default => 'Order update',
        };

        DB::table('learner_notifications')->insert([
            'id' => (string) Str::uuid(),
            'academy_id' => $academyId,
            'learner_id' => $order->learner_id,
            'type' => $type,
            'title' => $title,
            'body' => $reason,
            'data' => json_encode([
                'order_id' => (string) $order->id,
                'order_number' => (string) $order->order_number,
                'item_type' => $item['type'],
                // Same keys either way, so the learner site's alert list needs no branch to print
                // "what this was about" — only the deep link cares which surface it points at.
                'course_title' => $item['title'],
                'course_slug' => $item['slug'],
                'reason' => $reason,
            ], JSON_UNESCAPED_UNICODE),
            'created_at' => now(),
        ]);

        $this->messageLearner($academyId, $order, $item, $type, $reason);
    }

    /**
     * The step an order has reached, to its buyer by email, and by WhatsApp where the trainer
     * switched that on ({@see LmsWhatsApp}): placed (with where to send the money),
     * receipt received, approved, rejected with the reason, refunded.
     *
     * @param  array{type: string, id: string, title: string, slug: string}  $item
     */
    private function messageLearner(string $academyId, object $order, array $item, string $type, ?string $reason = null): void
    {
        $isProduct = $item['type'] === 'PRODUCT';
        $template = match ($type) {
            'ORDER_PLACED' => 'order_placed',
            'RECEIPT_RECEIVED' => 'receipt_received',
            'ORDER_APPROVED' => match (true) {
                $isProduct => 'product_approved',
                $this->coveredByCoupon($order) => 'order_free',
                default => 'order_approved',
            },
            'ORDER_REJECTED' => 'order_rejected',
            'ORDER_REFUNDED' => 'order_refunded',
            default => null,
        };
        if ($template === null) {
            return;
        }

        $facts = [
            ['order', (string) $order->order_number],
            ['item', $item['title']],
            ['amount', LmsMail::money((int) $order->price_minor, (string) $order->currency)],
        ];
        if ($type === 'ORDER_PLACED' && $order->payment_method_id !== null) {
            $method = DB::table('lms_payment_methods')->where('id', $order->payment_method_id)
                ->first(['label', 'account_name', 'account_number', 'bank_name']);
            if ($method !== null) {
                $facts[] = ['method', trim((string) $method->label.' '.(string) $method->bank_name)];
                $facts[] = ['account', (string) $method->account_number];
                $facts[] = ['holder', (string) $method->account_name];
            }
        }

        // Approved: straight to what was bought. Every other step: the order's own page.
        $path = match (true) {
            $type !== 'ORDER_APPROVED' || $item['slug'] === '' => '/orders/'.rawurlencode((string) $order->order_number),
            $isProduct => '/b/'.$item['slug'],
            default => '/watch/'.$item['slug'],
        };

        $vars = ['order' => (string) $order->order_number, 'item' => $item['title']];
        $opts = ['facts' => $facts, 'note' => $reason, 'path' => $path];

        app(LmsMail::class)->learner($academyId, (string) $order->buyer_email, $template, $vars, $opts);
        app(LmsWhatsApp::class)->order($academyId, $order, $template, $vars, $opts);
    }

    /** ISO-8601 UTC (or null) — the timestamp shape both clients expect. */
    public static function iso(mixed $value): ?string
    {
        return $value === null ? null : Carbon::parse($value)->utc()->toIso8601String();
    }
}
