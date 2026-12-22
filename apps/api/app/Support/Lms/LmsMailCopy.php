<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Services\Lms\LmsMail;

/**
 * The words of every email a course site sends, in Arabic and English.
 *
 * One place on purpose: the trainer's customers read these, so they are read and corrected as one
 * list. `:name` style placeholders are filled by {@see LmsMail}.
 *
 * Each entry: subject, heading, lines (paragraphs), and the label of its one button (or null).
 */
final class LmsMailCopy
{
    /** Templates a learner receives. */
    public const LEARNER = [
        'welcome', 'order_placed', 'receipt_received', 'order_approved', 'order_free', 'product_approved',
        'order_rejected', 'order_refunded', 'password_reset', 'certificate', 'account_ready', 'course_opened',
        'quiz_graded',
    ];

    /** Templates the trainer receives. */
    public const OWNER = [
        'owner_order_placed', 'owner_order_free', 'owner_receipt_uploaded', 'owner_booking', 'owner_paper_waiting',
        'owner_trial_ending', 'owner_plan_ending', 'owner_trial_ended', 'owner_plan_ended',
    ];

    /**
     * @return array{subject: string, heading: string, lines: list<string>, button: ?string}
     */
    public static function of(string $template, string $locale): array
    {
        $all = $locale === 'en' ? self::en() : self::ar();

        return $all[$template] ?? throw new \InvalidArgumentException("Unknown course-site email: {$template}");
    }

    /** @return array<string, string> the labels of the facts table and the footer */
    public static function labels(string $locale): array
    {
        return $locale === 'en'
            ? [
                'order' => 'Order number', 'item' => 'Item', 'amount' => 'Amount', 'method' => 'Pay by',
                'account' => 'Send to', 'holder' => 'Account name', 'buyer' => 'Buyer', 'email' => 'Email',
                'phone' => 'Phone', 'form' => 'Form', 'serial' => 'Certificate number', 'ends' => 'Ends on', 'coupon' => 'Coupon',
                'courses' => 'Your courses', 'course' => 'Course', 'score' => 'Your score', 'pass_mark' => 'Pass mark',
                'footer_learner' => 'You are receiving this because you have an account at :site.',
                'footer_owner' => 'Sent to you as the owner of :site on Acadmyq.',
                'free' => 'Free',
            ]
            : [
                'order' => 'رقم الطلب', 'item' => 'المشترى', 'amount' => 'المبلغ', 'method' => 'وسيلة الدفع',
                'account' => 'حوّل إلى', 'holder' => 'صاحب الحساب', 'buyer' => 'المشتري', 'email' => 'البريد',
                'phone' => 'الهاتف', 'form' => 'النموذج', 'serial' => 'رقم الشهادة', 'ends' => 'تنتهي في', 'coupon' => 'الكوبون',
                'courses' => 'المفتوح لك', 'course' => 'الدورة', 'score' => 'درجتك', 'pass_mark' => 'درجة النجاح',
                'footer_learner' => 'وصلتك هذه الرسالة لأن لك حساباً في :site.',
                'footer_owner' => 'أُرسلت إليك بصفتك صاحب :site على Acadmyq.',
                'free' => 'مجاني',
            ];
    }

    /** @return array<string, array{subject: string, heading: string, lines: list<string>, button: ?string}> */
    private static function ar(): array
    {
        return [
            'welcome' => [
                'subject' => 'أهلاً بك في :site',
                'heading' => 'أهلاً :name',
                'lines' => ['حسابك في :site جاهز. ادخل بالبريد وكلمة المرور اللذين اخترتهما، وكل ما تشتريه أو تلتحق به تجده في «دوراتي».'],
                'button' => 'تصفّح الدورات',
            ],
            'quiz_graded' => [
                'subject' => 'ظهرت درجتك في «:item»',
                'heading' => 'تم تصحيح إجاباتك',
                'lines' => ['أهلاً :name، صُحّحت إجاباتك في «:item». افتح الصفحة لتقرأ ما كُتب لك عليها.'],
                'button' => 'شاهد التصحيح',
            ],
            'owner_paper_waiting' => [
                'subject' => 'إجابات تنتظر تصحيحك: :item',
                'heading' => 'عندك إجابات تحتاج تصحيحاً',
                'lines' => ['سلّم :name «:item»، وفيه إجابات لا يصححها غيرك. تظهر له النتيجة بعد أن تضع الدرجات.', 'تصلك رسالة واحدة في اليوم لكل اختبار، والقائمة كاملة في صفحة الاختبارات.'],
                'button' => 'ابدأ التصحيح',
            ],
            'order_placed' => [
                'subject' => 'طلبك :order — حوّل المبلغ ثم ارفع الإيصال',
                'heading' => 'طلبك مسجّل ولم يُدفع بعد',
                'lines' => ['حوّل المبلغ إلى الحساب بالأسفل، ثم ارفع صورة الإيصال من صفحة الطلب. لا يُخصم أي مبلغ تلقائياً.'],
                'button' => 'افتح الطلب وارفع الإيصال',
            ],
            'receipt_received' => [
                'subject' => 'استلمنا إيصال الطلب :order',
                'heading' => 'إيصالك قيد المراجعة',
                'lines' => ['استلمنا إيصال التحويل. نراجعه ونفتح لك ما اشتريته فور تأكيده، وتصلك رسالة بالنتيجة.', 'لا تحوّل المبلغ مرة أخرى.'],
                'button' => 'تابع الطلب',
            ],
            'order_approved' => [
                'subject' => 'تم تأكيد الدفع — «:item» مفتوح لك',
                'heading' => 'الكورس مفتوح لك الآن',
                'lines' => ['أكّدنا وصول المبلغ للطلب :order. «:item» صار ضمن «دوراتي» وتستطيع البدء من الآن.'],
                'button' => 'ابدأ المشاهدة',
            ],
            'order_free' => [
                'subject' => '«:item» مفتوح لك',
                'heading' => 'الكورس مفتوح لك الآن',
                'lines' => ['غطّى الكوبون سعر «:item» كاملاً، فلا يلزمك تحويل أي مبلغ. تجده ضمن «دوراتي» وتستطيع البدء من الآن.'],
                'button' => 'ابدأ المشاهدة',
            ],
            'product_approved' => [
                'subject' => 'تم تأكيد الدفع — «:item» جاهز للتحميل',
                'heading' => 'ملفك جاهز للتحميل',
                'lines' => ['أكّدنا وصول المبلغ للطلب :order. تستطيع تحميل «:item» من حسابك في أي وقت.'],
                'button' => 'افتح الملف',
            ],
            'order_rejected' => [
                'subject' => 'لم نتمكن من تأكيد دفع الطلب :order',
                'heading' => 'لم نتمكن من تأكيد الدفع',
                'lines' => ['راجعنا إيصال الطلب :order ولم نستطع تأكيده. السبب مكتوب بالأسفل.', 'طلبك ما زال قائماً: صحّح ما يلزم وارفع إيصالاً آخر من صفحة الطلب.'],
                'button' => 'افتح الطلب',
            ],
            'order_refunded' => [
                'subject' => 'تم استرجاع مبلغ الطلب :order',
                'heading' => 'تم استرجاع المبلغ',
                'lines' => ['سُجّل استرجاع مبلغ الطلب :order عن «:item».'],
                'button' => 'افتح الطلب',
            ],
            'password_reset' => [
                'subject' => 'إعادة تعيين كلمة المرور — :site',
                'heading' => 'اختر كلمة مرور جديدة',
                'lines' => ['طُلبت إعادة تعيين كلمة المرور لحسابك في :site. الرابط صالح لمدة :minutes دقيقة ويُستخدم مرة واحدة.', 'إن لم تطلب ذلك فتجاهل هذه الرسالة، وكلمة مرورك تبقى كما هي.'],
                'button' => 'اختر كلمة مرور جديدة',
            ],
            'certificate' => [
                'subject' => 'شهادتك في «:item» جاهزة',
                'heading' => 'مبروك يا :name',
                'lines' => ['أتممت كل دروس «:item»، وشهادتك جاهزة للتحميل أو الطباعة.'],
                'button' => 'افتح الشهادة',
            ],
            'account_ready' => [
                'subject' => 'حسابك في :site جاهز — اختر كلمة المرور',
                'heading' => 'أهلاً :name',
                'lines' => ['فُتح لك حساب في :site بالبريد :email. اختر كلمة مرورك من الرابط بالأسفل ثم ادخل بها.', 'الرابط صالح لمدة :days أيام ويُستخدم مرة واحدة. إن انتهت مدته فاطلب رابطاً جديداً من «نسيت كلمة المرور» في صفحة الدخول.'],
                'button' => 'اختر كلمة المرور',
            ],
            'course_opened' => [
                'subject' => 'فُتح لك محتوى جديد في :site',
                'heading' => 'أهلاً :name',
                'lines' => ['أُضيف إلى «دوراتي» في حسابك ما هو مكتوب بالأسفل، وتستطيع البدء من الآن بنفس بريدك وكلمة مرورك.'],
                'button' => 'افتح دوراتي',
            ],
            'owner_order_placed' => [
                'subject' => 'طلب جديد :order — :item',
                'heading' => 'وصلك طلب جديد',
                'lines' => ['سجّل :buyer طلباً ولم يرفع الإيصال بعد. لا يلزمك شيء الآن: تصلك رسالة عند رفع الإيصال.'],
                'button' => 'افتح الطلبات',
            ],
            'owner_order_free' => [
                'subject' => 'تسجيل بكوبون :order — :item',
                'heading' => 'سجّل متعلم بكوبون يغطي السعر كاملاً',
                'lines' => ['فُتح «:item» لـ:buyer مباشرة لأن الكوبون غطّى السعر كاملاً. لا يوجد مبلغ تنتظره ولا إيصال تراجعه.'],
                'button' => 'افتح الطلبات',
            ],
            'owner_receipt_uploaded' => [
                'subject' => 'إيصال ينتظر مراجعتك — الطلب :order',
                'heading' => 'إيصال ينتظر مراجعتك',
                'lines' => ['رفع :buyer إيصال التحويل. تأكد من وصول المبلغ إلى حسابك، ثم اقبل الطلب ليُفتح له ما اشتراه، أو ارفضه مع ذكر السبب.'],
                'button' => 'راجع الإيصال',
            ],
            'owner_booking' => [
                'subject' => 'طلب حجز جديد من :buyer',
                'heading' => 'وصلك طلب حجز',
                'lines' => ['ملأ زائر نموذج الحجز في موقعك وينتظر ردّك.'],
                'button' => 'افتح طلبات الحجز',
            ],
            'owner_trial_ending' => [
                'subject' => 'تجربتك تنتهي خلال :days',
                'heading' => 'تجربتك تقترب من نهايتها',
                'lines' => ['بعد انتهاء التجربة يبقى موقعك مفتوحاً لمن اشترى منك ويتوقف البيع والتسجيل الجديد، ولا يُحذف شيء من محتواك.', 'للاستمرار دون توقف فعّل خطتك قبل هذا التاريخ.'],
                'button' => 'افتح الخطة',
            ],
            'owner_plan_ending' => [
                'subject' => 'فترتك المدفوعة تنتهي خلال :days',
                'heading' => 'فترتك المدفوعة تقترب من نهايتها',
                'lines' => ['جدّد قبل هذا التاريخ ليستمر البيع في موقعك دون توقف. التجديد يُضاف إلى ما بقي من فترتك ولا يضيع منه شيء.'],
                'button' => 'افتح الخطة',
            ],
            'owner_trial_ended' => [
                'subject' => 'انتهت تجربتك في Acadmyq',
                'heading' => 'انتهت فترة التجربة',
                'lines' => ['موقعك ما زال مفتوحاً لمن اشترى منك، وتوقف البيع والتسجيل الجديد. كل محتواك وطلابك وطلباتك محفوظة كما هي.', 'فعّل خطتك ليعود كل شيء كما كان.'],
                'button' => 'افتح الخطة',
            ],
            'owner_plan_ended' => [
                'subject' => 'انتهت فترتك المدفوعة في Acadmyq',
                'heading' => 'انتهت فترتك المدفوعة ولم تُجدَّد',
                'lines' => ['جدّد اشتراكك ليستمر موقعك في البيع. كل محتواك وطلابك وطلباتك محفوظة كما هي.'],
                'button' => 'افتح الخطة',
            ],
        ];
    }

    /** @return array<string, array{subject: string, heading: string, lines: list<string>, button: ?string}> */
    private static function en(): array
    {
        return [
            'welcome' => [
                'subject' => 'Welcome to :site',
                'heading' => 'Welcome, :name',
                'lines' => ['Your account at :site is ready. Sign in with the email and password you chose; everything you buy or join is under "My courses".'],
                'button' => 'Browse the courses',
            ],
            'quiz_graded' => [
                'subject' => 'Your score for ":item" is out',
                'heading' => 'Your answers were marked',
                'lines' => ['Hello :name, your answers to ":item" were marked. Open the page to read what was written about them.'],
                'button' => 'See the marks',
            ],
            'owner_paper_waiting' => [
                'subject' => 'Answers waiting for your marks: :item',
                'heading' => 'There are answers to mark',
                'lines' => [':name handed in ":item", and it has answers only you can mark. Their result comes out once you do.', 'You get one message a day for each quiz. The full list is on the quizzes page.'],
                'button' => 'Mark the answers',
            ],
            'order_placed' => [
                'subject' => 'Order :order: transfer the amount, then upload the receipt',
                'heading' => 'Your order is placed and not paid yet',
                'lines' => ['Transfer the amount to the account below, then upload a picture of the receipt from the order page. Nothing is charged automatically.'],
                'button' => 'Open the order and upload the receipt',
            ],
            'receipt_received' => [
                'subject' => 'We received the receipt for order :order',
                'heading' => 'Your receipt is being reviewed',
                'lines' => ['We received your transfer receipt. Once it is confirmed, what you bought opens and you get a message with the result.', 'Do not transfer the amount again.'],
                'button' => 'Follow the order',
            ],
            'order_approved' => [
                'subject' => 'Payment confirmed: ":item" is open',
                'heading' => 'Your course is open now',
                'lines' => ['We confirmed the payment for order :order. ":item" is under "My courses" and you can start now.'],
                'button' => 'Start watching',
            ],
            'order_free' => [
                'subject' => '":item" is open',
                'heading' => 'Your course is open now',
                'lines' => ['The coupon covered the whole price of ":item", so there is nothing to transfer. It is under "My courses" and you can start now.'],
                'button' => 'Start watching',
            ],
            'product_approved' => [
                'subject' => 'Payment confirmed: ":item" is ready to download',
                'heading' => 'Your file is ready',
                'lines' => ['We confirmed the payment for order :order. You can download ":item" from your account at any time.'],
                'button' => 'Open the file',
            ],
            'order_rejected' => [
                'subject' => 'We could not confirm the payment for order :order',
                'heading' => 'We could not confirm your payment',
                'lines' => ['We reviewed the receipt for order :order and could not confirm it. The reason is below.', 'Your order is still open: correct what is needed and upload another receipt from the order page.'],
                'button' => 'Open the order',
            ],
            'order_refunded' => [
                'subject' => 'Order :order was refunded',
                'heading' => 'Your order was refunded',
                'lines' => ['A refund was recorded for order :order, for ":item".'],
                'button' => 'Open the order',
            ],
            'password_reset' => [
                'subject' => 'Reset your password: :site',
                'heading' => 'Choose a new password',
                'lines' => ['A password reset was requested for your account at :site. The link works for :minutes minutes and only once.', 'If you did not ask for it, ignore this message and your password stays as it is.'],
                'button' => 'Choose a new password',
            ],
            'certificate' => [
                'subject' => 'Your certificate for ":item" is ready',
                'heading' => 'Congratulations, :name',
                'lines' => ['You finished every lesson of ":item". Your certificate is ready to download or print.'],
                'button' => 'Open the certificate',
            ],
            'account_ready' => [
                'subject' => 'Your account at :site is ready: choose a password',
                'heading' => 'Welcome, :name',
                'lines' => ['An account was opened for you at :site with the email :email. Choose your password from the link below, then sign in with it.', 'The link works for :days days and only once. If it runs out, ask for a new one from "Forgot password" on the sign-in page.'],
                'button' => 'Choose your password',
            ],
            'course_opened' => [
                'subject' => 'Something new is open for you at :site',
                'heading' => 'Hello, :name',
                'lines' => ['What is listed below was added to "My courses" in your account. You can start now, with the same email and password.'],
                'button' => 'Open my courses',
            ],
            'owner_order_placed' => [
                'subject' => 'New order :order: :item',
                'heading' => 'You have a new order',
                'lines' => [':buyer placed an order and has not uploaded a receipt yet. Nothing to do now: you get a message when the receipt arrives.'],
                'button' => 'Open orders',
            ],
            'owner_order_free' => [
                'subject' => 'Joined with a coupon, :order: :item',
                'heading' => 'A learner joined with a coupon for the full price',
                'lines' => ['":item" opened for :buyer at once, because the coupon covered the whole price. There is no money to wait for and no receipt to review.'],
                'button' => 'Open orders',
            ],
            'owner_receipt_uploaded' => [
                'subject' => 'A receipt is waiting for you: order :order',
                'heading' => 'A receipt is waiting for your review',
                'lines' => [':buyer uploaded a transfer receipt. Check that the money reached your account, then accept the order to open what they bought, or reject it with a reason.'],
                'button' => 'Review the receipt',
            ],
            'owner_booking' => [
                'subject' => 'New booking request from :buyer',
                'heading' => 'You have a booking request',
                'lines' => ['A visitor filled in the booking form on your site and is waiting for your answer.'],
                'button' => 'Open booking requests',
            ],
            'owner_trial_ending' => [
                'subject' => 'Your trial ends in :days',
                'heading' => 'Your trial is about to end',
                'lines' => ['After it ends your site stays open to the people who bought from you, and selling and new sign-ups stop. Nothing of your content is removed.', 'To carry on without a stop, activate your plan before that day.'],
                'button' => 'Open the plan',
            ],
            'owner_plan_ending' => [
                'subject' => 'Your paid period ends in :days',
                'heading' => 'Your paid period is about to end',
                'lines' => ['Renew before that day so your site keeps selling. A renewal is added to what is left of your period; none of it is lost.'],
                'button' => 'Open the plan',
            ],
            'owner_trial_ended' => [
                'subject' => 'Your Acadmyq trial has ended',
                'heading' => 'Your trial has ended',
                'lines' => ['Your site is still open to the people who bought from you; selling and new sign-ups have stopped. Your content, learners and orders are kept as they are.', 'Activate your plan to get everything back.'],
                'button' => 'Open the plan',
            ],
            'owner_plan_ended' => [
                'subject' => 'Your Acadmyq paid period has ended',
                'heading' => 'Your paid period ended and was not renewed',
                'lines' => ['Renew so your site keeps selling. Your content, learners and orders are kept as they are.'],
                'button' => 'Open the plan',
            ],
        ];
    }
}
