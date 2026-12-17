<?php

declare(strict_types=1);

namespace App\Support;

use Carbon\CarbonImmutable;

/**
 * The words of every WhatsApp message about a booking. Written when it is sent, so a reminder always
 * carries the time and the meeting link as they stand at that moment.
 */
final class DemoBookingMessage
{
    /** Every booking is made, shown and reminded about on this clock. */
    public const ZONE = 'Africa/Cairo';

    private const PRODUCTS = [
        'ACADEMY_MANAGEMENT' => 'نظام لأكاديمية', 'COURSE_PLATFORM' => 'منصة كورسات',
        'CUSTOM_BUILD' => 'موقع أو منصة مخصوصة', 'UNDECIDED' => 'لسه مش عارف',
    ];

    /** @param object $b the booking with its request's `name`, `product`, `message` and `typed_phone` */
    public static function text(object $b, string $audience, string $kind): string
    {
        if ($kind === 'REQUEST') {
            return implode("\n", array_filter($audience === 'OFFICE' ? self::request($b) : self::received($b), fn ($l) => $l !== null));
        }

        return implode("\n", array_filter($audience === 'OFFICE' ? self::office($b, $kind) : self::visitor($b, $kind), fn ($l) => $l !== null));
    }

    /** "الخميس ١٨ ديسمبر الساعة ٥:٣٠ م", on Cairo's clock. */
    public static function when(string $startsAt, bool $ar): string
    {
        $at = CarbonImmutable::parse($startsAt)->setTimezone(self::ZONE);

        return $ar
            ? $at->locale('ar')->translatedFormat('l j F').' الساعة '.$at->format('g:i').($at->hour < 12 ? ' صباحًا' : ' مساءً')
            : $at->locale('en')->translatedFormat('l j F').' at '.$at->format('g:i A');
    }

    /** @return list<?string> */
    private static function visitor(object $b, string $kind): array
    {
        $ar = $b->locale !== 'en';
        $name = self::firstName((string) $b->name);
        $meeting = $b->way === 'MEETING';
        $when = self::when((string) $b->starts_at, $ar);
        $page = AcademyUrl::platform();

        if ($ar) {
            $what = $meeting ? 'الميتنج' : 'المكالمة';
            $how = match (true) {
                ! $meeting => 'هنكلمك على الرقم ده.',
                $b->meeting_url !== null => 'لينك الميتنج: '.$b->meeting_url,
                default => 'لينك الميتنج هيوصلك هنا قبل الميعاد.',
            };

            return [
                'السلام عليكم'.($name !== '' ? ' '.$name : '').'، معاك Acadmyq.',
                match ($kind) {
                    'BOOKED' => "حجزنا {$what} يوم {$when} بتوقيت القاهرة، لمدة نص ساعة.",
                    'MOVED' => "ميعاد {$what} اتغيّر، وبقى يوم {$when} بتوقيت القاهرة.",
                    'CANCELLED' => "ميعاد {$what} يوم {$when} اتلغى.",
                    'LINK' => "ده لينك الميتنج بتاعنا يوم {$when} بتوقيت القاهرة:",
                    default => "بنفكرك بميعاد {$what} يوم {$when} بتوقيت القاهرة.",
                },
                match ($kind) {
                    'CANCELLED' => 'لحجز ميعاد تاني: '.$page.'/contact',
                    'LINK' => $b->meeting_url,
                    default => $how,
                },
                $kind === 'CANCELLED' ? null : 'لتغيير الميعاد أو إلغائه: '.$page.'/booking/'.$b->token,
            ];
        }

        $what = $meeting ? 'meeting' : 'call';
        $how = match (true) {
            ! $meeting => 'We’ll call you on this number.',
            $b->meeting_url !== null => 'Meeting link: '.$b->meeting_url,
            default => 'We’ll send the meeting link here beforehand.',
        };

        return [
            'Hello'.($name !== '' ? ' '.$name : '').', this is Acadmyq.',
            match ($kind) {
                'BOOKED' => "Your 30-minute {$what} is booked for {$when}, Cairo time.",
                'MOVED' => "Your {$what} has moved to {$when}, Cairo time.",
                'CANCELLED' => "Your {$what} on {$when} has been cancelled.",
                'LINK' => "Here is the link for our meeting on {$when}, Cairo time:",
                default => "A reminder of your {$what} on {$when}, Cairo time.",
            },
            match ($kind) {
                'CANCELLED' => 'To book another time: '.$page.'/contact',
                'LINK' => $b->meeting_url,
                default => $how,
            },
            $kind === 'CANCELLED' ? null : 'To change or cancel it: '.$page.'/booking/'.$b->token,
        ];
    }

    /** To someone who sent the form without a time. @return list<?string> */
    private static function received(object $b): array
    {
        $name = self::firstName((string) $b->name);

        return $b->locale !== 'en'
            ? ['السلام عليكم'.($name !== '' ? ' '.$name : '').'، معاك Acadmyq.', 'وصلنا طلبك، وهنكلمك على الرقم ده.']
            : ['Hello'.($name !== '' ? ' '.$name : '').', this is Acadmyq.', 'We’ve got your request and will contact you on this number.'];
    }

    /** The same, to the office: nobody has agreed a time, so somebody has to call. @return list<?string> */
    private static function request(object $b): array
    {
        $note = (string) $b->message;
        $what = match (true) {
            str_starts_with($note, '[Trial]') => 'حساب تجريبي',
            str_starts_with($note, '[Subscription]') => 'اشتراك',
            str_contains($note, 'ميتنج أونلاين') => 'ميتنج من غير ميعاد',
            default => 'مكالمة من غير ميعاد',
        };
        $note = self::note($note);

        return [
            "طلب جديد من الموقع: {$what}",
            'الاسم: '.$b->name,
            'الرقم: '.($b->phone ?? $b->typed_phone),
            'محتاج: '.(self::PRODUCTS[$b->product] ?? $b->product),
            $note !== '' ? 'كتب: '.mb_substr($note, 0, 400) : null,
            AcademyUrl::platform().'/admin/demo-requests',
        ];
    }

    /** What the visitor wrote, without the "[Demo] · call" the form puts in front of it. */
    private static function note(string $message): string
    {
        return (string) preg_replace('/^\[[^\]]+\](?: · (?:مكالمة تليفون|ميتنج أونلاين))?(?: · | )?/u', '', $message);
    }

    /** @return list<?string> */
    private static function office(object $b, string $kind): array
    {
        $note = self::note((string) $b->message);
        $meeting = $b->way === 'MEETING';

        return [
            match ($kind) {
                'BOOKED' => 'حجز جديد',
                'MOVED' => 'العميل غيّر الميعاد',
                'CANCELLED' => 'العميل لغى الميعاد',
                'DAY_BEFORE' => 'عندك ميعاد بكرة',
                default => 'عندك ميعاد كمان ساعة',
            }.': '.($meeting ? 'ميتنج' : 'مكالمة').' مع '.$b->name,
            self::when((string) $b->starts_at, true).' بتوقيت القاهرة',
            'الرقم: '.$b->phone,
            'محتاج: '.(self::PRODUCTS[$b->product] ?? $b->product),
            $kind === 'BOOKED' && $note !== '' ? 'كتب: '.mb_substr($note, 0, 400) : null,
            match (true) {
                ! $meeting || $kind === 'CANCELLED' => null,
                $b->meeting_url !== null => 'لينك الميتنج: '.$b->meeting_url,
                default => 'لسه محطتش لينك الميتنج.',
            },
            $kind === 'CANCELLED' ? null : AcademyUrl::platform().'/admin/demo-requests',
        ];
    }

    /**
     * One plain word, or nothing. The name is whatever a stranger typed, next to a number that may
     * not be theirs, so a sentence or a link must not travel to that number under our name.
     */
    private static function firstName(string $name): string
    {
        $word = preg_split('/\s+/u', trim($name))[0] ?? '';

        return preg_match('/^[\p{L}\p{M}\'’-]{2,20}$/u', $word) === 1 ? $word : '';
    }
}
