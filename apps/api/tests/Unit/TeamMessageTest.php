<?php

declare(strict_types=1);

use App\Services\Whatsapp\TeamMessage;
use Carbon\CarbonImmutable;

it('lays a message out the same way every time, each line reading from the right', function () {
    $text = (new TeamMessage('عملاء مستنيين رد', ['القسم الفرنسي', null], CarbonImmutable::parse('2026-12-27 21:33', 'Africa/Cairo')))
        ->section('كتبوا من شوية (2)')
        ->entry('العميل', "Assi *Ebnou*\n", ['الانتظار' => '15 دقيقة', 'الرقم' => null, 'آخر رسالة' => '«Merci»'])
        ->entry('العميل', 'أمل', ['الانتظار' => 'ساعة'])
        ->item('Karima: مفيش حجز')
        ->more(0)->line('')->entry('الاسم', ' ** ', [])->ask('حد يرد عليهم.')->link('https://x.test/crm')->text();

    expect($text)->toBe(implode("\n", [
        '*عملاء مستنيين رد*', 'القسم الفرنسي · الأحد 27/12 · 9:33 م',
        '', '*كتبوا من شوية (2)*',
        '', '1. العميل: *Assi Ebnou*', 'الانتظار: 15 دقيقة', 'آخر رسالة: «Merci»',
        '', '2. العميل: *أمل*', 'الانتظار: ساعة',
        "3. \u{200F}Karima: مفيش حجز",
        '', '', '4. الاسم: *بدون اسم*', '', '*المطلوب:* حد يرد عليهم.', '', 'التفاصيل: https://x.test/crm',
    ]));
});
