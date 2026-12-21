<?php

declare(strict_types=1);

namespace Tests\Concerns;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;

/**
 * The buying steps the order tests share: a learner on the public site, the client at the sales
 * desk, and the one thing no endpoint can produce any more — a second order for an item the learner
 * already has a live order for, written the way the code before the fix left it in a database.
 *
 * Expects the test to set `$this->academy`, `$this->owner`, `$this->subdomain` and
 * `$this->learnerToken`.
 */
trait SellsLmsItems
{
    /** The next request is made by the signed-in learner on the academy's site. */
    protected function onSite(): static
    {
        app()['auth']->forgetGuards();

        return $this->withHeaders([
            'X-Academy' => $this->subdomain,
            'Authorization' => "Bearer {$this->learnerToken}",
        ]);
    }

    /** The next request is made by the academy's owner in the panel. */
    protected function atDesk(): static
    {
        Sanctum::actingAs($this->owner);

        return $this;
    }

    protected function sendReceipt(string $number, string $file = 'receipt.jpg'): TestResponse
    {
        return $this->onSite()->post("/api/learn/orders/{$number}/receipt", [
            'receipt' => UploadedFile::fake()->image($file),
        ]);
    }

    protected function orderRow(string $number): object
    {
        $this->asAcademy($this->academy);

        return DB::table('course_orders')->where('order_number', $number)->first();
    }

    protected function orderId(string $number): string
    {
        return (string) $this->orderRow($number)->id;
    }

    protected function approveOrder(string $number): TestResponse
    {
        $id = $this->orderId($number);

        return $this->atDesk()->postJson("/api/courses/orders/{$id}/approve");
    }

    protected function rejectOrder(string $number, string $reason = 'The amount does not match.'): TestResponse
    {
        $id = $this->orderId($number);

        return $this->atDesk()->postJson("/api/courses/orders/{$id}/reject", ['reason' => $reason]);
    }

    protected function refundOrder(string $number, array $body = []): TestResponse
    {
        $id = $this->orderId($number);

        return $this->atDesk()->postJson("/api/courses/orders/{$id}/refund", $body);
    }

    /**
     * A second order beside `$number`, for the same learner and item, as a database written before
     * the fix can hold one. Returns its order number.
     *
     * @param  array<string,mixed>  $overrides
     */
    protected function orderLeftByOldCode(string $number, string $status = 'AWAITING_PAYMENT', array $overrides = []): string
    {
        $source = $this->orderRow($number);
        $new = (string) DB::selectOne('select app.next_course_order_number(?) as n', [$this->academy])->n;

        DB::table('course_orders')->insert($overrides + [
            'id' => (string) Str::uuid(),
            'academy_id' => $this->academy,
            'order_number' => $new,
            'learner_id' => $source->learner_id,
            'item_type' => $source->item_type,
            'course_id' => $source->course_id,
            'product_id' => $source->product_id,
            'price_minor' => $source->price_minor,
            'currency' => $source->currency,
            'status' => $status,
            'channel' => 'MANUAL',
            'payment_method_id' => $source->payment_method_id,
            'payment_method_type' => $source->payment_method_type,
            'buyer_name' => $source->buyer_name,
            'buyer_email' => $source->buyer_email,
            'buyer_phone' => $source->buyer_phone,
            'terms_accepted_at' => now(),
            'confirmed_at' => $status === 'PAID' ? now() : null,
            'created_at' => now()->addSecond(),
            'updated_at' => now()->addSecond(),
        ]);

        return $new;
    }

    /** Total of PAID orders, as the sales desk reports it. */
    protected function revenue(): int
    {
        return (int) $this->atDesk()->getJson('/api/courses/orders/summary')->assertOk()->json('stats.revenue_minor');
    }
}
