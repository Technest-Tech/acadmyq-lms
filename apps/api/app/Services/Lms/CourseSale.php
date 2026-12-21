<?php

declare(strict_types=1);

namespace App\Services\Lms;

use Illuminate\Support\Facades\DB;

/**
 * The ONE answer to "can a visitor get this course right now?" (docs/lms/14 R3).
 *
 * A course can be acquired when it has something to teach and a door that opens:
 *  - free → anyone signed in joins it;
 *  - paid → checkout is on AND the academy has a live receiving account, OR access codes are on.
 *
 * Publishing, the owner's editor, the public catalogue, checkout and the free join all read
 * {@see state()}, so a course is never advertised by one of them and refused by another.
 *
 * The rule refuses only at the moment of publishing. Once a course is live nothing here unpublishes
 * it: when its last door closes (the last receiving account is switched off, codes are turned off,
 * a price is added, the last lesson is deleted) it stays published and its learners stay in — it is
 * reported as not available, the site stops offering it, and the owner is told what to fix.
 */
final class CourseSale
{
    /** Nothing to learn yet. */
    public const NO_LESSONS = 'NO_LESSONS';

    /** Priced, and neither checkout (with a live account) nor a code can unlock it. */
    public const NO_PAYMENT_ROUTE = 'NO_PAYMENT_ROUTE';

    /**
     * The academy's live receiving accounts, by type and in the order the checkout lists them.
     * Types only: the account a method pays into is shown at checkout, behind sign-in, never here.
     *
     * @return list<string>
     */
    public static function activeMethodTypes(string $academyId): array
    {
        return DB::table('lms_payment_methods')
            ->where('academy_id', $academyId)
            ->where('is_active', true)
            ->orderBy('position')
            ->orderBy('type')
            ->pluck('type')
            ->map(fn ($type): string => (string) $type)
            ->all();
    }

    public static function acceptsPayments(string $academyId): bool
    {
        return DB::table('lms_payment_methods')
            ->where('academy_id', $academyId)
            ->where('is_active', true)
            ->exists();
    }

    public static function hasLessons(string $courseId): bool
    {
        return DB::table('lessons')->where('course_id', $courseId)->exists();
    }

    /**
     * How the course can be acquired, given the two facts it cannot know from its own row.
     *
     * `sells_online` keeps its meaning — the Buy button has somewhere to send the money — and
     * `available` is the whole answer; `sale_blocker` says why it is "no", for the owner.
     *
     * @param  object  $course  a courses row carrying price_minor, checkout_enabled, code_enabled
     * @return array{is_free: bool, checkout_enabled: bool, code_enabled: bool, sells_online: bool, available: bool, sale_blocker: ?string}
     */
    public static function state(object $course, bool $acceptsPayments, bool $hasLessons): array
    {
        $free = (int) ($course->price_minor ?? 0) === 0;
        $checkout = (bool) $course->checkout_enabled;
        $codes = (bool) $course->code_enabled;
        $sellsOnline = ! $free && $checkout && $acceptsPayments;

        $blocker = match (true) {
            ! $hasLessons => self::NO_LESSONS,
            ! $free && ! $sellsOnline && ! $codes => self::NO_PAYMENT_ROUTE,
            default => null,
        };

        return [
            'is_free' => $free,
            'checkout_enabled' => $checkout,
            'code_enabled' => $codes,
            'sells_online' => $sellsOnline,
            'available' => $blocker === null,
            'sale_blocker' => $blocker,
        ];
    }

    /**
     * Published courses that are priced and sold at checkout only, for an academy with no live
     * receiving account — what the payments screen warns about when the last one is switched off.
     *
     * @return list<array{id: string, title: string}>
     */
    public static function waitingForPaymentMethod(string $academyId): array
    {
        if (self::acceptsPayments($academyId)) {
            return [];
        }

        return DB::table('courses')
            ->where('academy_id', $academyId)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->where('price_minor', '>', 0)
            ->where('checkout_enabled', true)
            ->where('code_enabled', false)
            ->orderBy('title')
            ->limit(50)
            ->get(['id', 'title'])
            ->map(fn (object $c): array => ['id' => (string) $c->id, 'title' => (string) $c->title])
            ->all();
    }

    /** Refuse publishing a priced course nobody could buy. The web translates the code. */
    public static function refusePublish(): never
    {
        abort(response()->json([
            'code' => 'course_not_purchasable',
            'message' => 'Add a payment method or turn on access codes before publishing a paid course.',
        ], 422));
    }

    /** Refuse a purchase or a free join for a course that is not on offer right now. */
    public static function refuseSale(string $message = 'This course is not on sale right now.'): never
    {
        abort(response()->json(['code' => 'course_not_on_sale', 'message' => $message], 422));
    }
}
