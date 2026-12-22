<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\Coupons;
use App\Services\Lms\CourseOrders;
use App\Services\Lms\CourseSale;
use App\Services\Lms\SiteStanding;
use App\Support\Lms\Refusal;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/**
 * Checkout on the learner site (docs/lms/10 §3) — the «اشترِ الكورس» path that replaced «اطلب كود»
 * as the main way to buy.
 *
 * The flow the endpoints below serve, in order: open the checkout (course + price + the client's
 * receiving accounts) → place the order → transfer the money outside the app → upload the receipt →
 * watch the order's status page until the client approves it, at which point the enrollment already
 * exists and the course simply opens.
 *
 * Codes are NOT replaced. A course whose `code_enabled` is on still shows "I have a code" and
 * `RedemptionController` still grants access without any of this.
 *
 * Everything is `learner.auth`-gated: you buy as somebody. The academy comes from the subdomain
 * (ResolveAcademyContext) and RLS scopes every row to it.
 */
final class CheckoutController extends Controller
{
    use InteractsWithLearner;

    /**
     * A receipt is a phone screenshot or a bank PDF — 8 MB is generous for both. PHP has to let a
     * file that size in for this rule to be the one that answers: `upload_max_filesize` and
     * `post_max_size` above 8M. Below that PHP drops the file first; {@see assertReceiptFile} still
     * calls it "too large", but for a file that is within this limit.
     */
    private const MAX_RECEIPT_KB = 8192;

    /** What a receipt may be, by the extension its content resolves to. */
    private const RECEIPT_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'pdf'];

    public function __construct(private readonly CourseOrders $orders) {}

    /**
     * GET /api/learn/checkout/{slug} — everything the checkout screen renders: the course being
     * bought, the price, the client's active receiving accounts, and the learner's order if they
     * already started one. `open_order` is the order "buy" would return to, so it includes a
     * rejected order that is waiting for a corrected receipt.
     *
     * On a lapsed site nobody is shown accounts to pay into: someone who already holds the course
     * is sent on to it as always, anyone else gets 422 `site_lapsed` (their own orders stay
     * reachable from the orders page).
     */
    public function show(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $course = $this->sellableCourse($slug);
        $learner = $this->learner();

        if ($this->isEnrolled((string) $course->id)) {
            return response()->json([
                'already_enrolled' => true,
                'course' => $this->courseDto($course),
            ]);
        }

        SiteStanding::refuseNew();

        $open = $this->orders->liveOrder((string) $learner->getKey(), 'COURSE', (string) $course->id);

        return response()->json([
            'already_enrolled' => false,
            'course' => $this->courseDto($course),
            'currency' => $this->academyCurrency($academyId),
            'payment_methods' => $this->activeMethods(),
            'open_order' => $open === null ? null : $this->orderDto($open),
            // Whether a coupon box is worth showing: some code works on this course today.
            'takes_coupon' => Coupons::offeredFor($academyId, (string) $course->id),
            'buyer' => [
                'full_name' => $learner->full_name,
                'email' => $learner->email,
                'phone' => $learner->phone,
            ],
        ]);
    }

    /**
     * POST /api/learn/checkout/{slug}/coupon — what a coupon takes off this course for this learner.
     *
     * Only an answer to show: nothing is reserved, and placing the order works it out again. Refusals
     * are {@see Coupons}': `coupon_invalid`, `coupon_expired`, `coupon_other_course`,
     * `coupon_already_used`, `coupon_used_up`.
     */
    public function coupon(Request $request, string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        SiteStanding::refuseNew();
        $course = $this->sellableCourse($slug);
        $data = $request->validate(['coupon_code' => ['required', 'string', 'max:60']]);

        $quote = Coupons::quote($academyId, $course, (string) $this->learner()->getKey(), $data['coupon_code']);

        return response()->json(['coupon' => [
            'code' => $quote['code'],
            'list_price_minor' => $quote['list_price_minor'],
            'discount_minor' => $quote['discount_minor'],
            'total_minor' => $quote['total_minor'],
        ]]);
    }

    /**
     * POST /api/learn/courses/{slug}/orders — place the order.
     *
     * Consent is a precondition, not a checkbox we hope was ticked: no `accept_terms`, no order
     * (docs/lms/10 §3), and the acceptance timestamp is stored on the row.
     */
    public function store(Request $request, string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        SiteStanding::refuseNew();
        $learner = $this->learner();
        $course = $this->sellableCourse($slug);

        $data = $request->validate([
            'payment_method_id' => ['sometimes', 'nullable', 'uuid'],
            'accept_terms' => ['accepted'],
            'coupon_code' => ['sometimes', 'nullable', 'string', 'max:60'],
        ]);

        if ($this->isEnrolled((string) $course->id)) {
            return response()->json([
                'ok' => false,
                'code' => 'already_enrolled',
                'reason' => 'already_enrolled',
                'message' => 'You already have access to this course.',
            ], 409);
        }

        // The same rule that decides what the catalogue offers (CourseSale): no live receiving
        // account, or nothing in the course yet, and no new order is opened — whatever the page
        // the buyer still had open said.
        $sale = CourseSale::state(
            $course,
            CourseSale::acceptsPayments($academyId),
            CourseSale::hasLessons((string) $course->id),
        );
        if (! $sale['sells_online'] || ! $sale['available']) {
            CourseSale::refuseSale();
        }

        $order = $this->orders->place(
            $academyId,
            $course,
            $learner,
            $this->academyCurrency($academyId),
            $data['payment_method_id'] ?? null,
            couponCode: $data['coupon_code'] ?? null,
        );

        return response()->json([
            'ok' => true,
            // PAID already when a coupon covered the whole price: the course is open.
            'order' => $this->orderDto($order),
        ], 201);
    }

    /**
     * GET /api/learn/checkout/product/{slug} — the same screen for a book (docs/lms/11).
     *
     * Deliberately a separate action rather than a `?type=` on the course one: the two refusals
     * differ ("this course is free, just enrol" vs "this book is free, just download it") and the
     * already-owns short-circuit reads a different table. Everything downstream — methods, receipt
     * upload, the status page — is shared, because it is the same order.
     */
    public function showProduct(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $product = $this->sellableProduct($slug);
        $learner = $this->learner();

        if ($this->ownsProduct((string) $product->id)) {
            return response()->json([
                'already_owned' => true,
                'product' => $this->productDto($product),
            ]);
        }

        SiteStanding::refuseNew();

        $open = $this->orders->liveOrder((string) $learner->getKey(), 'PRODUCT', (string) $product->id);

        return response()->json([
            'already_owned' => false,
            'product' => $this->productDto($product),
            'currency' => $this->academyCurrency($academyId),
            'payment_methods' => $this->activeMethods(),
            'open_order' => $open === null ? null : $this->orderDto($open),
            'buyer' => [
                'full_name' => $learner->full_name,
                'email' => $learner->email,
                'phone' => $learner->phone,
            ],
        ]);
    }

    /** POST /api/learn/products/{slug}/orders — buy a book. */
    public function storeProduct(Request $request, string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        SiteStanding::refuseNew();
        $learner = $this->learner();
        $product = $this->sellableProduct($slug);

        $data = $request->validate([
            'payment_method_id' => ['sometimes', 'nullable', 'uuid'],
            'accept_terms' => ['accepted'],
        ]);

        if ($this->ownsProduct((string) $product->id)) {
            return response()->json([
                'ok' => false,
                'code' => 'already_owned',
                'reason' => 'already_owned',
                'message' => 'You already own this item.',
            ], 409);
        }

        if ($this->activeMethods() === []) {
            Refusal::because('no_payment_method', 'This site is not accepting online orders right now.');
        }

        $order = $this->orders->place(
            $academyId,
            $product,
            $learner,
            $this->academyCurrency($academyId),
            $data['payment_method_id'] ?? null,
            itemType: 'PRODUCT',
        );

        return response()->json([
            'ok' => true,
            'order' => $this->orderDto($order),
        ], 201);
    }

    /** GET /api/learn/orders — the learner's own order history. */
    public function index(): JsonResponse
    {
        $this->currentAcademyId();
        $learner = $this->learner();

        // LEFT joins, both of them: an order is over exactly one of the two, so an inner join to
        // either would drop half the history the moment a client starts selling books.
        $rows = DB::table('course_orders as o')
            ->leftJoin('courses as c', 'c.id', '=', 'o.course_id')
            ->leftJoin('digital_products as p', 'p.id', '=', 'o.product_id')
            ->where('o.learner_id', $learner->getKey())
            ->orderByDesc('o.created_at')
            ->limit(100)
            ->get([
                'o.*',
                DB::raw('coalesce(c.title, p.title) as item_title'),
                DB::raw('coalesce(c.slug, p.slug) as item_slug'),
                DB::raw('coalesce(c.cover_image_path, p.cover_image_path) as item_cover'),
            ]);

        return response()->json([
            'orders' => $rows->map(fn (object $o): array => $this->orderDto($o)),
        ]);
    }

    /**
     * GET /api/learn/orders/{number} — one order + how to pay it + what has been submitted.
     *
     * `has_access` is whether the learner holds the item right now. The status does not say: a
     * refund can leave the course open (another source, or the office's choice), and the office can
     * remove access from a paid order. The page offers "open the course" on this, not on the status.
     */
    public function showOrder(string $number): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $order = $this->ownOrder($number);

        $isProduct = (string) ($order->item_type ?? 'COURSE') === 'PRODUCT';
        $item = DB::table($isProduct ? 'digital_products' : 'courses')
            ->where('id', $isProduct ? $order->product_id : $order->course_id)
            // A book has no subtitle column; `courseDto` reads it with `?? null`, so one select
            // cannot serve both — pick the columns the table actually has.
            ->first($isProduct
                ? ['id', 'title', 'slug', 'cover_image_path', 'price_minor', 'compare_at_minor']
                : ['id', 'title', 'slug', 'subtitle', 'cover_image_path', 'price_minor', 'compare_at_minor']);

        $receipts = DB::table('course_order_receipts')
            ->where('order_id', $order->id)
            ->orderByDesc('created_at')
            ->get(['id', 'method_type', 'sender_name', 'sender_reference', 'amount_minor',
                'paid_at', 'note', 'review_status', 'rejection_reason', 'created_at'])
            ->map(fn (object $r): array => [
                'id' => (string) $r->id,
                'method_type' => (string) $r->method_type,
                'sender_name' => $r->sender_name,
                'sender_reference' => $r->sender_reference,
                'amount_minor' => $r->amount_minor === null ? null : (int) $r->amount_minor,
                'paid_at' => $this->iso($r->paid_at),
                'note' => $r->note,
                'review_status' => (string) $r->review_status,
                'rejection_reason' => $r->rejection_reason,
                'created_at' => $this->iso($r->created_at),
            ]);

        // Set only for an order left beside another by an older build: the order to go to instead.
        $replacement = $this->orders->replacedBy($order);

        $hasAccess = DB::table($isProduct ? 'product_entitlements' : 'enrollments')
            ->where('academy_id', $academyId)
            ->where('learner_id', $order->learner_id)
            ->where($isProduct ? 'product_id' : 'course_id', $isProduct ? $order->product_id : $order->course_id)
            ->where('status', 'ACTIVE')
            ->exists();

        return response()->json([
            'order' => $this->orderDto($order),
            'has_access' => $hasAccess,
            'continue_with' => $replacement === null ? null : [
                'order_number' => (string) $replacement->order_number,
                'status' => (string) $replacement->status,
            ],
            // `course` stays the key an existing status page reads; `item` is the honest name and
            // carries the type, so the page can label a book "download" and a course "start".
            'course' => $item === null ? null : $this->courseDto($item),
            'item' => $item === null ? null : $this->courseDto($item) + [
                'item_type' => $isProduct ? 'PRODUCT' : 'COURSE',
            ],
            'receipts' => $receipts,
            // Only an order that still needs paying shows account numbers, and never on a lapsed
            // site: nobody is asked to send new money to a trainer whose plan has stopped.
            'payment_methods' => ! SiteStanding::isLapsed()
                && in_array($order->status, ['AWAITING_PAYMENT', 'UNDER_REVIEW', 'REJECTED'], true)
                ? $this->activeMethods()
                : [],
        ]);
    }

    /**
     * POST /api/learn/orders/{number}/method — switch the receiving account before paying. Refused
     * on a lapsed site (422 `site_lapsed`), which shows no accounts to switch to.
     */
    public function chooseMethod(Request $request, string $number): JsonResponse
    {
        $this->currentAcademyId();
        SiteStanding::refuseNew();
        $order = $this->ownOrder($number);

        $data = $request->validate(['payment_method_id' => ['required', 'uuid']]);

        if (! in_array($order->status, ['AWAITING_PAYMENT', 'REJECTED'], true)) {
            $order->status === 'UNDER_REVIEW'
                ? Refusal::because('order_under_review', 'This order is already being reviewed.')
                : Refusal::because('order_closed', 'This order is closed.');
        }

        $this->orders->setMethod($order, $data['payment_method_id']);

        return response()->json(['ok' => true, 'order' => $this->orderDto($this->orders->find((string) $order->id))]);
    }

    /**
     * POST /api/learn/orders/{number}/receipt — upload the transfer proof.
     *
     * The file goes to the PRIVATE disk; only its key is stored. Staff read it back through a
     * capability-gated stream, never a public URL (docs/lms/10 §2).
     *
     * Still taken on a lapsed site: the learner may have sent the money before the plan stopped,
     * and their proof must not be lost. It waits, UNDER_REVIEW, for the trainer to come back.
     *
     * A file that cannot be a receipt is refused before anything is kept, with what IS allowed in
     * the answer (`max_mb`, `types`): 422 `receipt_too_large`, `receipt_wrong_type`,
     * `receipt_missing`, or `receipt_upload_failed` when it did not arrive whole.
     */
    public function uploadReceipt(Request $request, string $number): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $order = $this->ownOrder($number);

        $this->assertReceiptFile($request);

        $data = $request->validate([
            'receipt' => ['required', 'file', 'mimes:'.implode(',', self::RECEIPT_TYPES), 'max:'.self::MAX_RECEIPT_KB],
            'payment_method_id' => ['sometimes', 'nullable', 'uuid'],
            'sender_name' => ['sometimes', 'nullable', 'string', 'max:200'],
            'sender_reference' => ['sometimes', 'nullable', 'string', 'max:120'],
            'amount_minor' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'paid_at' => ['sometimes', 'nullable', 'date'],
            'note' => ['sometimes', 'nullable', 'string', 'max:1000'],
        ]);

        // Before the file is kept: a refused receipt leaves nothing behind on the disk.
        $this->orders->assertTakesReceipt($order);

        $file = $request->file('receipt');
        $ext = $file->extension() ?: 'jpg';
        $dir = 'lms-order-receipts/'.substr(preg_replace('/[^A-Za-z0-9]/', '', $academyId) ?? '', 0, 12);
        $path = $file->storeAs($dir, (string) Str::uuid().'.'.$ext, 'local');

        $this->orders->attachReceipt($academyId, $order, $path, [
            'method_id' => $data['payment_method_id'] ?? null,
            'sender_name' => $data['sender_name'] ?? null,
            'sender_reference' => $data['sender_reference'] ?? null,
            'amount_minor' => $data['amount_minor'] ?? null,
            'paid_at' => $data['paid_at'] ?? null,
            'note' => $data['note'] ?? null,
        ]);

        return response()->json([
            'ok' => true,
            'order' => $this->orderDto($this->orders->find((string) $order->id)),
        ], 201);
    }

    /** POST /api/learn/orders/{number}/cancel — the learner's own out. */
    public function cancel(string $number): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $order = $this->ownOrder($number);

        $this->orders->cancel($academyId, (string) $order->id, null, 'LEARNER', byLearner: true);

        return response()->json(['ok' => true]);
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────

    /**
     * Refuse a file that cannot be a receipt, in a way the site can word: which rule it broke, and
     * the size and types that are allowed. The same rules as the validation in
     * {@see uploadReceipt}; this only gives their failure a code.
     */
    private function assertReceiptFile(Request $request): void
    {
        $rules = Validator::make($request->only('receipt'), [
            'receipt' => ['required', 'file', 'mimes:'.implode(',', self::RECEIPT_TYPES), 'max:'.self::MAX_RECEIPT_KB],
        ]);
        if (! $rules->fails()) {
            return;
        }

        $broke = array_map('strtolower', array_keys($rules->failed()['receipt'] ?? []));
        $file = $request->file('receipt');
        $maxMb = intdiv(self::MAX_RECEIPT_KB, 1024);
        // PHP's own ceiling (upload_max_filesize) hands over a broken upload, not a big one.
        $droppedForSize = $file instanceof UploadedFile
            && in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);

        [$code, $message] = match (true) {
            $droppedForSize, in_array('max', $broke, true) => ['receipt_too_large', "The receipt is larger than {$maxMb} MB."],
            in_array('mimes', $broke, true) => ['receipt_wrong_type', 'The receipt must be an image (JPG, PNG, WEBP, HEIC) or a PDF.'],
            in_array('uploaded', $broke, true) => ['receipt_upload_failed', 'The file did not arrive. Try again.'],
            default => ['receipt_missing', 'Attach the transfer receipt.'],
        };

        Refusal::field('receipt', $code, $message, ['max_mb' => $maxMb, 'types' => self::RECEIPT_TYPES]);
    }

    /**
     * A published course that can actually be bought right now. Every refusal is separate on
     * purpose: "not for sale" and "free, just click enroll" are different answers, and a checkout
     * that silently 404s on a free course would look like a bug to the buyer.
     */
    private function sellableCourse(string $slug): object
    {
        $course = DB::table('courses')
            ->where('slug', $slug)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->first(['id', 'title', 'slug', 'subtitle', 'cover_image_path', 'price_minor', 'compare_at_minor',
                'checkout_enabled', 'code_enabled']);

        if ($course === null) {
            Refusal::because('course_not_found', 'Course not found.', 404);
        }
        if ((int) $course->price_minor === 0) {
            Refusal::because('course_is_free', 'This course is free — no payment is needed.');
        }
        if (! $course->checkout_enabled) {
            CourseSale::refuseSale('This course is not sold online.');
        }

        return $course;
    }

    /**
     * A published product that can actually be bought right now (docs/lms/11). Same three separate
     * refusals as a course, for the same reason: "not sold here" and "it's free, just download it"
     * are different answers, and collapsing them into a 404 would read as a broken link.
     */
    private function sellableProduct(string $slug): object
    {
        $product = DB::table('digital_products')
            ->where('slug', $slug)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->first(['id', 'title', 'slug', 'cover_image_path', 'price_minor', 'compare_at_minor', 'checkout_enabled']);

        if ($product === null) {
            Refusal::because('item_not_found', 'Item not found.', 404);
        }
        if ((int) $product->price_minor === 0) {
            Refusal::because('item_is_free', 'This item is free — no payment is needed.');
        }
        if (! $product->checkout_enabled) {
            Refusal::because('item_not_on_sale', 'This item is not sold online.');
        }

        return $product;
    }

    /** Does the signed-in learner already hold this product? */
    private function ownsProduct(string $productId): bool
    {
        return DB::table('product_entitlements')
            ->where('learner_id', $this->learner()->getKey())
            ->where('product_id', $productId)
            ->where('status', 'ACTIVE')
            ->exists();
    }

    /** @return array<string,mixed> */
    private function productDto(object $p): array
    {
        return $this->courseDto($p) + ['item_type' => 'PRODUCT'];
    }

    /** The learner's OWN order, addressed by its human-quotable number. */
    private function ownOrder(string $number): object
    {
        $order = DB::table('course_orders')
            ->where('order_number', $number)
            ->where('learner_id', $this->learner()->getKey())
            ->first();

        if ($order === null) {
            Refusal::because('order_not_found', 'Order not found.', 404);
        }

        return $order;
    }

    /**
     * The client's active receiving accounts. Account numbers only ever leave the API on this
     * signed-in path — the public catalog never carries them.
     *
     * @return list<array<string,mixed>>
     */
    private function activeMethods(): array
    {
        return DB::table('lms_payment_methods')
            ->where('is_active', true)
            ->orderBy('position')
            ->orderBy('type')
            ->get(['id', 'type', 'label', 'account_name', 'account_number', 'bank_name', 'instructions'])
            ->map(fn (object $m): array => [
                'id' => (string) $m->id,
                'type' => (string) $m->type,
                'label' => $m->label,
                'account_name' => $m->account_name,
                'account_number' => $m->account_number,
                'bank_name' => $m->bank_name,
                'instructions' => $m->instructions,
            ])
            ->all();
    }

    /** @return array<string,mixed> */
    private function courseDto(object $c): array
    {
        return [
            'id' => (string) $c->id,
            'title' => (string) $c->title,
            'slug' => (string) $c->slug,
            'subtitle' => $c->subtitle ?? null,
            'cover_image_path' => LmsMedia::coverUrl($c->cover_image_path ?? null),
            'price_minor' => (int) ($c->price_minor ?? 0),
            'compare_at_minor' => $this->priceBefore($c),
        ];
    }

    /** @return array<string,mixed> */
    private function orderDto(object $o): array
    {
        return [
            'id' => (string) $o->id,
            'order_number' => (string) $o->order_number,
            'status' => (string) $o->status,
            'price_minor' => (int) $o->price_minor,
            'list_price_minor' => (int) ($o->list_price_minor ?? $o->price_minor),
            'discount_minor' => (int) $o->discount_minor,
            'coupon_code' => $o->coupon_code,
            'currency' => (string) $o->currency,
            'channel' => (string) $o->channel,
            'payment_method_id' => $o->payment_method_id === null ? null : (string) $o->payment_method_id,
            'payment_method_type' => $o->payment_method_type,
            'rejection_reason' => $o->rejection_reason,
            'refund_reason' => $o->refund_reason ?? null,
            'submitted_at' => $this->iso($o->submitted_at),
            'confirmed_at' => $this->iso($o->confirmed_at),
            'created_at' => $this->iso($o->created_at),
            // What was bought. The `course_*` keys are kept (and now filled from whichever table
            // the order points at) so an older client build keeps rendering a title rather than a
            // blank row; `item_*` is what new surfaces should read.
            'item_type' => (string) ($o->item_type ?? 'COURSE'),
            'item_title' => $o->item_title ?? null,
            'item_slug' => $o->item_slug ?? null,
            'course_title' => $o->item_title ?? null,
            'course_slug' => $o->item_slug ?? null,
            'course_cover' => isset($o->item_cover) ? LmsMedia::coverUrl($o->item_cover) : null,
        ];
    }
}
