<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\Lms\Refusal;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * What a coupon takes off a course, and whether this learner may use it (docs/lms/v1 V1-10).
 *
 * The one place a discount is calculated: the checkout asks for a {@see quote} to show, and placing
 * the order asks again under a lock ({@see take}). A screen only ever prints what came back.
 *
 * A use is an order that carries the coupon and was not cancelled. Nothing counts uses on the side,
 * so nothing can drift from the orders:
 *  - a cancelled order, by the learner or the desk, gives its use back;
 *  - a rejected order keeps it, because it still takes a new receipt and can still become a sale. It
 *    is over when it is cancelled, and that is when the use comes back;
 *  - a refunded order was a sale: its use stays spent.
 */
final class Coupons
{
    /** An order in this state no longer holds its coupon. */
    private const RELEASED = 'CANCELLED';

    public const KINDS = ['PERCENT', 'AMOUNT'];

    /**
     * One way to write a code, whoever types it: capitals, no spaces, 0-9 digits. A learner copies it
     * from a story or a voice note, on a keyboard that may type Arabic digits.
     */
    public static function normalise(?string $code): string
    {
        $digits = array_combine(
            ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩', '۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'],
            [...range('0', '9'), ...range('0', '9')],
        );

        return mb_strtoupper(preg_replace('/\s+/u', '', strtr((string) $code, $digits)) ?? '');
    }

    /** What comes off a price: never more than the price itself. */
    public static function discount(string $kind, int $value, int $priceMinor): int
    {
        $off = $kind === 'PERCENT' ? intdiv($priceMinor * $value + 50, 100) : $value;

        return max(0, min($priceMinor, $off));
    }

    /** SQL for the number of uses of the coupon in `$alias`. */
    public static function usesSql(string $alias): string
    {
        return "(select count(*) from course_orders o where o.coupon_id = {$alias}.id and o.status <> '".self::RELEASED."')";
    }

    /** Is there any coupon a learner could use on this course today? Decides if the checkout asks. */
    public static function offeredFor(string $academyId, string $courseId): bool
    {
        return DB::table('course_coupons as k')
            ->where('k.academy_id', $academyId)
            ->where('k.is_active', true)
            ->where(fn ($q) => $q->whereNull('k.course_id')->orWhere('k.course_id', $courseId))
            ->where(fn ($q) => $q->whereNull('k.ends_at')->orWhere('k.ends_at', '>=', Carbon::now()->toIso8601String()))
            ->whereRaw('(k.max_uses is null or k.max_uses > '.self::usesSql('k').')')
            ->exists();
    }

    /**
     * What the learner would pay, or a refusal that says why the code does not work. Reads only: the
     * order decides again.
     *
     * @return array{id: string, code: string, list_price_minor: int, discount_minor: int, total_minor: int}
     */
    public static function quote(string $academyId, object $course, string $learnerId, string $code): array
    {
        return self::check(self::find($academyId, $code, lock: false), $course, $learnerId);
    }

    /**
     * The same answer for an order about to be written, with the coupon locked until the request's
     * transaction ends: two learners reaching for the last use wait for each other, and the second
     * counts the first one's order. Call it before the first write.
     *
     * @return array{id: string, code: string, list_price_minor: int, discount_minor: int, total_minor: int}
     */
    public static function take(string $academyId, object $course, string $learnerId, string $code): array
    {
        return self::check(self::find($academyId, $code, lock: true), $course, $learnerId);
    }

    private static function find(string $academyId, string $code, bool $lock): ?object
    {
        $code = self::normalise($code);

        return $code === '' ? null : DB::table('course_coupons')
            ->where('academy_id', $academyId)
            ->where('code', $code)
            ->when($lock, fn ($q) => $q->lockForUpdate())
            ->first();
    }

    /** @return array{id: string, code: string, list_price_minor: int, discount_minor: int, total_minor: int} */
    private static function check(?object $coupon, object $course, string $learnerId): array
    {
        // A code that was switched off reads as one that does not exist: neither will work later.
        if ($coupon === null || ! $coupon->is_active) {
            Refusal::field('coupon_code', 'coupon_invalid', 'This coupon code is not valid.');
        }
        if ($coupon->ends_at !== null && Carbon::parse($coupon->ends_at)->isPast()) {
            Refusal::field('coupon_code', 'coupon_expired', 'This coupon has ended.');
        }
        if ($coupon->course_id !== null && (string) $coupon->course_id !== (string) $course->id) {
            Refusal::field('coupon_code', 'coupon_other_course', 'This coupon is for another course.');
        }

        $uses = fn () => DB::table('course_orders')
            ->where('coupon_id', $coupon->id)
            ->where('status', '!=', self::RELEASED);

        // The learner's own use before the limit: "you used it" is the answer they can act on.
        if ($uses()->where('learner_id', $learnerId)->exists()) {
            Refusal::field('coupon_code', 'coupon_already_used', 'You have already used this coupon.');
        }
        if ($coupon->max_uses !== null && $uses()->count() >= (int) $coupon->max_uses) {
            Refusal::field('coupon_code', 'coupon_used_up', 'This coupon has been used up.');
        }

        $price = (int) $course->price_minor;
        $off = self::discount((string) $coupon->kind, (int) $coupon->value, $price);

        return [
            'id' => (string) $coupon->id,
            'code' => (string) $coupon->code,
            'list_price_minor' => $price,
            'discount_minor' => $off,
            'total_minor' => $price - $off,
        ];
    }
}
