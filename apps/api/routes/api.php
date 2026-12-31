<?php

declare(strict_types=1);

use App\Http\Controllers\AcademyAdminController;
use App\Http\Controllers\AcademyExportController;
use App\Http\Controllers\AcademyProfileController;
use App\Http\Controllers\AcademyRoleController;
use App\Http\Controllers\AcademySettingsController;
use App\Http\Controllers\AcademyTaskController;
use App\Http\Controllers\AcademyWhatsAppController;
use App\Http\Controllers\Accounting\AccountingController;
use App\Http\Controllers\Accounting\DiscountPresetController;
use App\Http\Controllers\Accounting\FamilyAccountController;
use App\Http\Controllers\Accounting\ProfitController;
use App\Http\Controllers\Accounting\ReceiptController;
use App\Http\Controllers\Accounting\RenewalPolicyController;
use App\Http\Controllers\Accounting\SettlementController;
use App\Http\Controllers\Accounting\TreasuryController;
use App\Http\Controllers\Admin\AcademyAutomationController;
use App\Http\Controllers\Admin\AcademyController;
use App\Http\Controllers\Admin\AcademyLogoController;
use App\Http\Controllers\Admin\AcademySubscriptionController;
use App\Http\Controllers\Admin\ClientActivityController;
use App\Http\Controllers\Admin\ClientAiController;
use App\Http\Controllers\Admin\ClientController;
use App\Http\Controllers\Admin\ClientDeletedController;
use App\Http\Controllers\Admin\ClientDomainController;
use App\Http\Controllers\Admin\ClientPaymentController;
use App\Http\Controllers\Admin\ClientToolController;
use App\Http\Controllers\Admin\CompanyController;
use App\Http\Controllers\Admin\DashboardController;
use App\Http\Controllers\Admin\DemoBookingController as AdminDemoBookingController;
use App\Http\Controllers\Admin\DemoRequestController as AdminDemoRequestController;
use App\Http\Controllers\Admin\Finance\ClientController as FinanceClientController;
use App\Http\Controllers\Admin\Finance\DealController as FinanceDealController;
use App\Http\Controllers\Admin\Finance\DuesController as FinanceDuesController;
use App\Http\Controllers\Admin\Finance\OverviewController as FinanceOverviewController;
use App\Http\Controllers\Admin\Finance\PaymentController as FinancePaymentController;
use App\Http\Controllers\Admin\Finance\SubmissionController as FinanceSubmissionController;
use App\Http\Controllers\Admin\HelpVideoController;
use App\Http\Controllers\Admin\LmsOversightController;
use App\Http\Controllers\Admin\PlanController;
use App\Http\Controllers\Admin\PlatformAssistantController;
use App\Http\Controllers\Admin\RoleController;
use App\Http\Controllers\Admin\SalesLeadController;
use App\Http\Controllers\Admin\SettingsController;
use App\Http\Controllers\Admin\SupportInboxController;
use App\Http\Controllers\Admin\SystemHealthController;
use App\Http\Controllers\Admin\UserController;
use App\Http\Controllers\Admin\VideoOversightController;
use App\Http\Controllers\Admin\WhatsAppGroupController;
use App\Http\Controllers\Api\WhatsAppApiController;
use App\Http\Controllers\AssistantController;
use App\Http\Controllers\AuditController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\BillingModeController;
use App\Http\Controllers\Centre\CentreSubscriptionController;
use App\Http\Controllers\Centre\GroupDefaultsController;
use App\Http\Controllers\Centre\HolidayController;
use App\Http\Controllers\Centre\TermBreakController;
use App\Http\Controllers\CentreDashboardController;
use App\Http\Controllers\CertificateTemplateController;
use App\Http\Controllers\ClientErrorController;
use App\Http\Controllers\Crm\InboxController;
use App\Http\Controllers\Crm\IntakeController;
use App\Http\Controllers\Crm\LeadController;
use App\Http\Controllers\Crm\WorkController;
use App\Http\Controllers\DemoSlotController;
use App\Http\Controllers\Enrolment\EnrolmentFormController;
use App\Http\Controllers\Enrolment\EnrolmentRequestController;
use App\Http\Controllers\EntitlementController;
use App\Http\Controllers\ExchangeRateController;
use App\Http\Controllers\FamilyXpayController;
use App\Http\Controllers\Groups\ClassGroupController;
use App\Http\Controllers\Groups\ClassGroupLessonController;
use App\Http\Controllers\Groups\CourseStudentsController;
use App\Http\Controllers\Groups\CourseTermController;
use App\Http\Controllers\Groups\GroupAbsenceAlertController;
use App\Http\Controllers\Groups\GroupAccountsController;
use App\Http\Controllers\Groups\GroupAssessmentController;
use App\Http\Controllers\Groups\GroupBoardController;
use App\Http\Controllers\Groups\GroupTermReportController;
use App\Http\Controllers\Groups\GroupWaitlistController;
use App\Http\Controllers\Groups\SubstituteController;
use App\Http\Controllers\HelpController;
use App\Http\Controllers\InvoiceController;
use App\Http\Controllers\Learner\AuthController as LearnerAuthController;
use App\Http\Controllers\Learner\BlogController as LearnerBlogController;
use App\Http\Controllers\Learner\BookingController as LearnerBookingController;
use App\Http\Controllers\Learner\CatalogController as LearnerCatalogController;
use App\Http\Controllers\Learner\CertificateController as LearnerCertificateController;
use App\Http\Controllers\Learner\CheckoutController as LearnerCheckoutController;
use App\Http\Controllers\Learner\MyCoursesController as LearnerMyCoursesController;
use App\Http\Controllers\Learner\NotificationController as LearnerNotificationController;
use App\Http\Controllers\Learner\PasswordResetController as LearnerPasswordResetController;
use App\Http\Controllers\Learner\PlayerController as LearnerPlayerController;
use App\Http\Controllers\Learner\PreviewController as LearnerPreviewController;
use App\Http\Controllers\Learner\ProductController as LearnerProductController;
use App\Http\Controllers\Learner\QuizController as LearnerQuizController;
use App\Http\Controllers\Learner\RedemptionController as LearnerRedemptionController;
use App\Http\Controllers\Learner\SiteController as LearnerSiteController;
use App\Http\Controllers\LessonPackageController;
use App\Http\Controllers\LessonPolicyController;
use App\Http\Controllers\LessonReminderController;
use App\Http\Controllers\LessonReportController;
use App\Http\Controllers\Levels\LevelController;
use App\Http\Controllers\Levels\StudentLevelController;
use App\Http\Controllers\Lms\BlogPostController as LmsBlogPostController;
use App\Http\Controllers\Lms\BookingFormController as LmsBookingFormController;
use App\Http\Controllers\Lms\BookingRequestController as LmsBookingRequestController;
use App\Http\Controllers\Lms\CertificateRegisterController;
use App\Http\Controllers\Lms\CertificateSettingsController;
use App\Http\Controllers\Lms\CodeController;
use App\Http\Controllers\Lms\CouponController;
use App\Http\Controllers\Lms\CourseController;
use App\Http\Controllers\Lms\CourseMessagesController;
use App\Http\Controllers\Lms\DashboardController as LmsDashboardController;
use App\Http\Controllers\Lms\LearnerAdminController;
use App\Http\Controllers\Lms\LearnerIntakeController;
use App\Http\Controllers\Lms\LessonController;
use App\Http\Controllers\Lms\MediaController;
use App\Http\Controllers\Lms\MediaDeliveryController;
use App\Http\Controllers\Lms\OrderController as LmsOrderController;
use App\Http\Controllers\Lms\OverviewController as LmsOverviewController;
use App\Http\Controllers\Lms\PaymentMethodController as LmsPaymentMethodController;
use App\Http\Controllers\Lms\ProductController as LmsProductController;
use App\Http\Controllers\Lms\QuizAttemptController;
use App\Http\Controllers\Lms\QuizBankController;
use App\Http\Controllers\Lms\QuizController;
use App\Http\Controllers\Lms\SectionController;
use App\Http\Controllers\Lms\SiteProfileController as LmsSiteProfileController;
use App\Http\Controllers\Lms\WatchSettingsController;
use App\Http\Controllers\NotificationController;
use App\Http\Controllers\PackagePaymentController;
use App\Http\Controllers\PaymentSettingsController;
use App\Http\Controllers\PayoutController;
use App\Http\Controllers\PaypalOrderController;
use App\Http\Controllers\PayrollLessonController;
use App\Http\Controllers\People\FamilyPayController;
use App\Http\Controllers\People\GuardianController;
use App\Http\Controllers\People\GuardianPortalController;
use App\Http\Controllers\People\StaffController;
use App\Http\Controllers\People\StaffSalaryController;
use App\Http\Controllers\People\StudentController;
use App\Http\Controllers\People\StudyItemController;
use App\Http\Controllers\People\TeacherController;
use App\Http\Controllers\People\TeamActorController;
use App\Http\Controllers\Public\AcademyPaymentController;
use App\Http\Controllers\Public\BrandAssetController;
use App\Http\Controllers\Public\CourseShareController;
use App\Http\Controllers\Public\DemoBookingController as PublicDemoBookingController;
use App\Http\Controllers\Public\DemoRequestController as PublicDemoRequestController;
use App\Http\Controllers\Public\EnrolmentController as PublicEnrolmentController;
use App\Http\Controllers\Public\SelfTrialController;
use App\Http\Controllers\Public\ShowcaseController;
use App\Http\Controllers\Public\TenantSiteController;
use App\Http\Controllers\Public\WhatsAppConnectController;
use App\Http\Controllers\Quality\QualityReportController;
use App\Http\Controllers\Quality\QualityRubricController;
use App\Http\Controllers\Quality\TeacherAdjustmentController;
use App\Http\Controllers\Quality\TeacherPerformanceController;
use App\Http\Controllers\ReportCardTemplateController;
use App\Http\Controllers\ReportFieldController;
use App\Http\Controllers\Rooms\RoomController;
use App\Http\Controllers\RunningExpenseController;
use App\Http\Controllers\Scheduling\AttendanceController;
use App\Http\Controllers\Scheduling\CalendarController;
use App\Http\Controllers\Scheduling\CancellationRequestController;
use App\Http\Controllers\Scheduling\ClockController;
use App\Http\Controllers\Scheduling\GenerateSessionsController;
use App\Http\Controllers\Scheduling\ScheduleController;
use App\Http\Controllers\Scheduling\SessionController;
use App\Http\Controllers\Scheduling\SessionFollowUpController;
use App\Http\Controllers\Scheduling\SessionJoinController;
use App\Http\Controllers\Scheduling\SessionPostponeController;
use App\Http\Controllers\Scheduling\SessionSubstituteController;
use App\Http\Controllers\Scheduling\SupervisionStatsController;
use App\Http\Controllers\Scheduling\TeacherPunctualityController;
use App\Http\Controllers\SessionReportController;
use App\Http\Controllers\SpecializationController;
use App\Http\Controllers\StaffDepartmentController;
use App\Http\Controllers\StudentProgressReportController;
use App\Http\Controllers\Support\SupportRequestController;
use App\Http\Controllers\TeacherReportController;
use App\Http\Controllers\Trials\TrialController;
use App\Http\Controllers\Video\LivekitWebhookController;
use App\Http\Controllers\Video\VideoJoinController;
use App\Http\Controllers\Video\VideoModerationController;
use App\Http\Controllers\Video\VideoRecordingController;
use App\Http\Controllers\Video\VideoRoomController;
use App\Http\Controllers\WhatsAppAssistantController;
use App\Http\Controllers\WhatsAppDeskController;
use App\Http\Controllers\WhatsAppHubController;
use App\Http\Controllers\WhatsAppWebhookController;
use App\Http\Controllers\XpayCheckoutController;
use App\Http\Controllers\XpayWebhookController;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

/*
| Public health check (Master Spec / Sprint 0 §5). No auth.
| Returns 200 with a degraded payload (db: "error") rather than crashing
| when the database is unreachable — TC-0.9 / TC-0.10 / TC-0.11.
*/
Route::get('/health', function (): JsonResponse {
    $db = 'ok';

    try {
        DB::select('select 1');
    } catch (Throwable) {
        $db = 'error';
    }

    // Is the scheduler alive, and is it doing its job? Two ages, no tenant data. The cron that
    // drives every recurring job was missing from the production box for two months and nothing
    // noticed, because nothing anywhere reported on it. `scheduler_age_seconds` goes stale within
    // minutes of cron dying; `last_roll_age_hours` goes stale if cron lives but the daily session
    // roll-forward is failing — the pair that would have caught this in a day instead of a
    // quarter. Both null until the first run after deploy.
    $scheduler = ['age_seconds' => null, 'last_roll_age_hours' => null];
    try {
        $beat = Cache::get('scheduler.heartbeat_at');
        $roll = Cache::get('scheduler.last_roll_at');
        $scheduler['age_seconds'] = $beat !== null ? now()->diffInSeconds(Carbon::parse($beat), true) : null;
        $scheduler['last_roll_age_hours'] = $roll !== null ? now()->diffInHours(Carbon::parse($roll), true) : null;
    } catch (Throwable) {
        // A health check never fails on its own instrumentation.
    }

    return response()->json([
        'app' => 'ok',
        'db' => $db,
        'scheduler' => $scheduler,
        'version' => config('app.version'),
        'time' => now()->utc()->toIso8601String(),
    ]);
});

/*
| Public auth entry point. Login runs OUTSIDE the tenant context (the user is not yet
| known); the RlsBypassUserProvider performs the credential lookup under RLS. The SPA
| primes the CSRF cookie via GET /sanctum/csrf-cookie (registered by Sanctum) first.
*/
Route::post('/auth/login', [AuthController::class, 'login']);
// The only two anonymous writes on the management side: request a reset link (always 202, never
// an oracle for which emails exist) and consume one. Tighter throttles than login — a caller has
// no business asking for many of these.
Route::middleware('throttle:5,1')->post('/auth/forgot-password', [AuthController::class, 'forgotPassword']);
Route::middleware('throttle:10,1')->post('/auth/reset-password', [AuthController::class, 'resetPassword']);

/*
| Public invoice view (Sprint 7 §6). Token-authenticated — no Sanctum session required.
| Rate-limited to 60 req/min per IP to prevent enumeration of invoice tokens.
| Registered BEFORE the authenticated group to avoid the auth:sanctum middleware.
*/
Route::middleware(['throttle:60,1'])->group(function () {
    Route::get('/i/{token}', [InvoiceController::class, 'publicShow']);
    // The public payment receipt (docs/groups/01-ACCOUNTING.md) — `/rc/`, since `/r/` is a room link.
    Route::get('/rc/{token}', [ReceiptController::class, 'publicShow']);
    // The parent's page — one private link per family: children, lessons, reports, bills (read-only).
    Route::get('/p/{token}', [GuardianPortalController::class, 'publicShow']);
    // A file the teacher attached to a homework or a material: answers with a fresh signed address.
    Route::get('/p/{token}/files/{id}', [GuardianPortalController::class, 'publicFile']);
    // One payment link per family: every child's due package bill and the total, on one page.
    Route::get('/f/{token}', [FamilyPayController::class, 'publicShow']);
    // ── Centre enrolment form (docs/centre-profile Phase 2 §6) ───────────────────────────────────
    // The centre's public registration page: one stable link per academy, resolved by token like
    // /p and /f. The submit shares the course site's booking throttle: an anonymous write that
    // lands in a human's inbox needs no more than a real visitor could.
    Route::get('/e/{token}', [PublicEnrolmentController::class, 'show'])->where('token', '[A-Za-z0-9]+');
    Route::post('/e/{token}', [PublicEnrolmentController::class, 'store'])
        ->middleware('throttle:learn-booking')->where('token', '[A-Za-z0-9]+');
    // ── end centre enrolment form ──────────────────────────────────────────────────────────────

    // Public video join-by-link (archive/video-platform/docs/06 + 08-ROOM-ACCESS §2/§3). Role-separated
    // links: a guest/host/monitor token (/r/{token}) OR a readable per-academy slug
    // (/r/{academy}/{room}). NOT Sanctum-gated; the room + link role are resolved via SECURITY
    // DEFINER readers, and an authenticated host is still detected in the controller.
    // The token is now an auto-generated SHORT link (`{kebab-name}-{code}`, 08-ROOM-ACCESS §14), so the
    // pattern allows the `-` separator; legacy [A-Za-z0-9] tokens still match.
    Route::post('/video/join/{token}', [VideoJoinController::class, 'join'])->where('token', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/join-slug/{academy}/{room}', [VideoJoinController::class, 'joinBySlug'])
        ->where('academy', '[a-z0-9][a-z0-9-]*')
        ->where('room', '[a-z0-9][a-z0-9-]*');

    // Waiting room (08-ROOM-ACCESS §13). The waiting guest short-polls knockStatus(); a host runs the
    // queue via the manage credential (= the room's host_token), so the no-login host link works too.
    // The `manageToken` is the room's host_token — now a SHORT link (`{kebab-name}-{code}`, §14), so its
    // pattern must allow the `-` like /video/join above; legacy [A-Za-z0-9] host_tokens still match. The
    // `knockToken` is a separate bearer secret (generateSecret(), strictly [A-Za-z0-9]) — no `-`.
    Route::post('/video/knock/{knockToken}', [VideoJoinController::class, 'knockStatus'])
        ->where('knockToken', '[A-Za-z0-9]+');
    Route::get('/video/manage/{manageToken}/knocks', [VideoJoinController::class, 'listKnocks'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/manage/{manageToken}/knocks/{knockId}', [VideoJoinController::class, 'decideKnock'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*')
        ->where('knockId', '[0-9a-fA-F-]{36}');

    // No-login host actions (08-ROOM-ACCESS §13.5): moderation + recording driven by the manage
    // credential (= the room's host_token), so an unregistered teacher controls the class from the
    // host link alone — no account, no login. Possession of the secret IS the authority.
    Route::post('/video/manage/{manageToken}/participants/{identity}/mute', [VideoModerationController::class, 'muteByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/manage/{manageToken}/participants/{identity}/mute-video', [VideoModerationController::class, 'muteVideoByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/manage/{manageToken}/participants/{identity}/remove', [VideoModerationController::class, 'removeByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/manage/{manageToken}/end', [VideoModerationController::class, 'endByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::post('/video/manage/{manageToken}/recording', [VideoRecordingController::class, 'startByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');
    Route::delete('/video/manage/{manageToken}/recording', [VideoRecordingController::class, 'stopByManage'])
        ->where('manageToken', '[A-Za-z0-9][A-Za-z0-9-]*');

    // PayPal Checkout (public, token-authenticated). The token identifies the invoice;
    // credentials are fetched server-side via app.paypal_config_by_token (SECURITY DEFINER).
    // Rate-limited at the same 60 req/min tier as the invoice view to prevent abuse.
    Route::post('/i/{token}/paypal/create-order', [PaypalOrderController::class, 'createOrder']);
    Route::post('/i/{token}/paypal/capture/{orderId}', [PaypalOrderController::class, 'captureOrder']);

    // XPay hosted checkout (public, token-authenticated). `session` opens the hosted page the payer
    // is redirected to; `session/{id}` is the return page's confirmation fallback for a client whose
    // webhook endpoint is missing or slow — the webhook at /webhooks/xpay/{academy} remains the
    // source of truth, and both paths settle through the same XpayFulfillment rule.
    Route::post('/i/{token}/xpay/session', [XpayCheckoutController::class, 'createSession']);
    Route::get('/i/{token}/xpay/session/{id}', [XpayCheckoutController::class, 'syncSession'])
        ->where('id', '[A-Za-z0-9_]+');
    // The same, for one card payment of a whole family's dues (the `/f/` page) — split across the bills.
    Route::post('/f/{token}/xpay/session', [FamilyXpayController::class, 'createSession']);
    Route::get('/f/{token}/xpay/session/{id}', [FamilyXpayController::class, 'syncSession'])
        ->where('id', '[A-Za-z0-9_]+');

    // Public academy pay page (Platform↔Academy billing). An academy views its bill + the platform's
    // InstaPay/Vodafone Cash details and uploads a transfer screenshot. Token-authenticated, no
    // Sanctum; `/a/` prefix avoids clashing with the student `/i/` invoice page.
    Route::get('/a/{token}', [AcademyPaymentController::class, 'show']);
    Route::post('/a/{token}/submit', [AcademyPaymentController::class, 'submit']);

    // Public "connect your WhatsApp" page (docs/whatsapp-api). The Super Admin generates a link for
    // an academy and hands it to the client; the client opens /wa-connect/{token} (no login), starts a
    // gateway session, and scans the QR. The token → academy resolution is a SECURITY DEFINER reader.
    Route::post('/wa/connect/{token}/start', [WhatsAppConnectController::class, 'start'])->where('token', '[A-Za-z0-9_-]+');
    Route::get('/wa/connect/{token}/qr', [WhatsAppConnectController::class, 'qr'])->where('token', '[A-Za-z0-9_-]+');
    Route::get('/wa/connect/{token}/status', [WhatsAppConnectController::class, 'status'])->where('token', '[A-Za-z0-9_-]+');
});

/*
| Marketing-site demo requests (the public site's one conversion action). Anonymous by definition —
| the person filling the form has no account — so it sits outside Sanctum with the other token-less
| public endpoints, and writes through the one `demo_requests` RLS policy that is not super-admin.
|
| Its own tight named limiter ON TOP of the 60/min group: 6 an hour per IP. A prospect fills this in
| once, so a ceiling that low costs a real visitor nothing and makes the endpoint useless as a spam
| target. The controller adds a honeypot; between them there is no captcha to fail on a slow phone.
*/
if (app()->environment('showcase')) {
    Route::get('/public/showcase/{kind}', [ShowcaseController::class, 'show'])->whereIn('kind', ['quran', 'centre'])
        ->middleware('throttle:60,1,showcase-ready');
    // An hourly ceiling too: each launch uses up a ready-made academy.
    Route::post('/public/showcase', [ShowcaseController::class, 'open'])
        ->middleware(['throttle:6,1,showcase-launch', 'throttle:30,60,showcase-hour']);
}

Route::get('/public/self-trial', [SelfTrialController::class, 'status'])->middleware('throttle:60,1');
Route::post('/public/self-trial/start', [SelfTrialController::class, 'start'])->middleware('throttle:self-trial');
Route::post('/public/self-trial/back', [SelfTrialController::class, 'back'])->middleware('throttle:self-trial');
Route::post('/public/self-trial/verify', [SelfTrialController::class, 'verify'])->middleware('throttle:self-trial-code');
Route::post('/public/self-trial/progress', [SelfTrialController::class, 'progress'])->middleware('throttle:40,1');
Route::get('/public/demo-slots', [DemoSlotController::class, 'available'])->middleware('throttle:60,1');
// The visitor's own booking, by the private link they were given.
Route::get('/public/demo-bookings/{token}', [PublicDemoBookingController::class, 'show'])->middleware('throttle:60,1');
// Every change messages the visitor's phone, so there are only so many of them in an hour.
Route::middleware('throttle:10,60,demo-booking')->group(function () {
    Route::post('/public/demo-bookings/{token}/move', [PublicDemoBookingController::class, 'move']);
    Route::post('/public/demo-bookings/{token}/cancel', [PublicDemoBookingController::class, 'cancel']);
});
Route::middleware(['throttle:60,1', 'throttle:demo-requests'])
    ->post('/public/demo-requests', [PublicDemoRequestController::class, 'store']);

/*
| A client's uploaded logo (Super Admin → client page). PUBLIC because every surface that paints it —
| the branded sign-in, the subdomain front door, the learner site — is seen before anyone logs in.
| Its own, looser throttle rather than the 60/min public group: this is an <img> on pages a whole
| office may open at once, and it must never compete with the pay/invoice pages for that budget. The
| filename is a per-upload UUID, so the response is immutable and a replaced logo is a NEW url.
*/
Route::middleware(['throttle:300,1'])->group(function () {
    Route::get('/brand/{academy}/logo/{file}', [BrandAssetController::class, 'logo'])
        ->whereUuid('academy')->where('file', '[A-Za-z0-9._-]+');
    Route::get('/brand/{academy}/share/{name}.jpg', [BrandAssetController::class, 'share'])
        ->whereUuid('academy')->where('name', '[A-Za-z0-9_-]+');
    // The picture beside a course or book link in a chat (docs/lms/v1 V1-10).
    Route::get('/learn-share/{academy}/{kind}/{id}.jpg', [CourseShareController::class, 'show'])
        ->whereUuid(['academy', 'id'])->whereIn('kind', ['course', 'book'])->name('lms.share-cover');
});

/*
| External WhatsApp API (docs/whatsapp-api). Per-academy API-key auth (Authorization: Bearer <key>),
| resolved to a tenant context by `wa.apikey` — NOT Sanctum. Registered BEFORE the authenticated group
| so it never picks up the session/CSRF stack. A coarse per-IP throttle blunts invalid-key floods; the
| inner `wa-api` limiter is keyed per resolved API key (AppServiceProvider).
*/
/*
| Leads sent in by the academy's own site (docs/crm-api). The same per-academy API keys, on an
| academy that holds the CRM instead of WhatsApp automation.
*/
Route::middleware(['throttle:120,1', 'wa.apikey:crm', 'throttle:wa-api'])->post('/crm/v1/leads', [IntakeController::class, 'store']);

Route::middleware(['throttle:120,1', 'wa.apikey', 'throttle:wa-api'])->prefix('wa/v1')->group(function () {
    Route::post('/messages', [WhatsAppApiController::class, 'send']);
    Route::get('/contacts/{phone}', [WhatsAppApiController::class, 'checkNumber'])->where('phone', '[0-9+ ]+');
    Route::get('/status', [WhatsAppApiController::class, 'status']);
});

/*
| Internal webhook from the self-hosted WhatsApp gateway (apps/wa-gateway). NOT a Sanctum route —
| the gateway authenticates with an HMAC signature verified by the `wa.webhook` middleware. Carries
| connection/QR/message events; the controller maps each to its academy via the signed payload.
*/
Route::post('/internal/wa/webhook', [WhatsAppWebhookController::class, 'handle'])->middleware('wa.webhook');

/*
| Internal webhook from the self-hosted LiveKit server (archive/video-platform/docs). NOT a Sanctum route —
| LiveKit signs each webhook with a JWT (verified by the `livekit.webhook` middleware) whose sha256
| claim must match the body. Carries egress/participant/room events; the controller resolves the
| academy from the room-name suffix and writes inside Tenancy::withContext.
*/
Route::post('/internal/livekit/webhook', [LivekitWebhookController::class, 'handle'])->middleware('livekit.webhook');

/*
| Inbound webhook from XPay (docs.xpay.app) — how a card payment on a student invoice becomes a PAID
| invoice. NOT a Sanctum route: the `xpay.webhook` middleware verifies XPay's HMAC-SHA256 signature
| over the raw body within a 5-minute replay window.
|
| The URL is PER ACADEMY because the signing secret is: every client has its own XPay merchant
| account and its own `whsec_*`. The academy id here only selects which secret to verify against —
| it is an identifier, not a credential, and the signature is the sole authority. Throttled well
| above the WhatsApp tier since all of a client's deliveries arrive from XPay's shared egress.
*/
Route::post('/webhooks/xpay/{academy}', [XpayWebhookController::class, 'handle'])
    ->middleware(['throttle:300,1', 'xpay.webhook'])
    ->where('academy', '[0-9a-fA-F-]{36}');

/*
| Which product answers on a client's subdomain (docs/lms/02 §"one address space, two products").
| `<handle>.<root>` serves the course site for a course-platform client and the management system's
| branded sign-in for everyone else; the web middleware asks this before it routes, and the sign-in
| page asks it again for the client's name + logo. Same `resolve.academy` bridge as the learner site
| below — the handle IS the tenant, and an unknown handle 404s.
*/
Route::middleware(['throttle:tenant-site', 'resolve.academy'])->get('/site', [TenantSiteController::class, 'show']);

/*
| LMS public course site (docs/lms). NOT Sanctum-gated: the tenant is resolved from the SUBDOMAIN
| (the web layer forwards it as the `X-Academy` header) by `resolve.academy`, which sets the RLS
| context for the whole request. Learners authenticate with a Sanctum BEARER token on the `learner`
| guard; `learner.auth` asserts the token belongs to an ACTIVE learner of this academy. The public
| leg (register/login/catalog) needs only the academy; the protected leg (me/redeem/player/progress)
| additionally needs the learner. `{slug}` is constrained so it never captures a literal path segment.
*/
Route::middleware(['throttle:learn-read', 'resolve.academy', 'site.open'])->prefix('learn')->group(function () {
    // The one anonymous surface where a caller can guess a password or mint accounts: a much
    // tighter, per-IP-per-academy ceiling on top of the group's read limit (docs/lms/02).
    Route::middleware('throttle:learn-auth')->group(function () {
        Route::post('/auth/register', [LearnerAuthController::class, 'register']);
        Route::post('/auth/login', [LearnerAuthController::class, 'login']);
        // Password reset (docs/lms/10 §2). Deliberately NOT learner.auth — someone who cannot sign
        // in is exactly who needs it. `forgot-password` always answers 202, so the site cannot be
        // used to test whether an address is a customer; the token is delivered over the academy's
        // own WhatsApp session (mail is the fallback), and only its sha256 is ever stored.
        Route::post('/auth/forgot-password', [LearnerPasswordResetController::class, 'request']);
        Route::post('/auth/reset-password', [LearnerPasswordResetController::class, 'reset']);
    });
    // The site's own content (docs/lms/09) — brand + section copy the shared template renders. The
    // layout fetches it server-side on every page, so it precedes everything learner-specific.
    Route::get('/site', [LearnerSiteController::class, 'show']);
    Route::get('/courses', [LearnerCatalogController::class, 'index']);
    Route::get('/courses/{slug}', [LearnerCatalogController::class, 'show'])->where('slug', '[a-z0-9-]+');
    // The free preview lesson (docs/lms/14 R4). Public on purpose — the course page advertises it to
    // people who have no account yet — and narrow on purpose: a preview lesson of a published
    // course, once its upload is READY, and nothing else. The player's `/lessons/{id}/playback`
    // below stays behind learner.auth and the enrolment check. Its own, tighter throttle: every
    // answer is a signed URL to a video file.
    Route::get('/courses/{slug}/lessons/{id}/preview', [LearnerPreviewController::class, 'playback'])
        ->middleware('throttle:learn-preview')->where('slug', '[a-z0-9-]+')->whereUuid('id');
    // The page a certificate's QR code opens: anyone may check one by the number printed on it.
    Route::get('/certificates/{serial}', [LearnerCertificateController::class, 'show'])
        ->middleware('throttle:learn-verify')->where('serial', '[A-Za-z0-9-]{4,40}');
    // The bookshop (docs/lms/11). Public, like the course catalogue — and so is the free sample,
    // deliberately: asking someone to register before they can read a sample chapter is exactly the
    // friction that loses the sale. Paid files are never resolvable from here.
    Route::get('/products', [LearnerProductController::class, 'index']);
    Route::get('/products/{slug}', [LearnerProductController::class, 'show'])->where('slug', '[a-z0-9-]+');
    Route::get('/products/{slug}/preview/{fileId}', [LearnerProductController::class, 'preview'])
        ->where('slug', '[a-z0-9-]+')->whereUuid('fileId');
    // The blog (docs/lms/12). Public and read-only — an article behind a sign-up wall is not
    // marketing. Drafts don't exist here: an unpublished slug 404s like one never written.
    Route::get('/posts', [LearnerBlogController::class, 'index']);
    Route::get('/posts/{slug}', [LearnerBlogController::class, 'show'])->where('slug', '[a-z0-9-]+');
    // Booking forms (docs/lms/13) — "book a consultation", "book a course", named by the client.
    // Anonymous on purpose (a sign-up wall in front of "call me back" loses the lead); a signed-in
    // learner's token is honoured when present. The submit has its own, much tighter, throttle:
    // it is the one public write that lands in a human's inbox.
    Route::get('/bookings/{slug}', [LearnerBookingController::class, 'show'])->where('slug', '[a-z0-9-]+');
    Route::post('/bookings/{slug}', [LearnerBookingController::class, 'store'])
        ->middleware('throttle:learn-booking')->where('slug', '[a-z0-9-]+');

    Route::middleware('learner.auth')->group(function () {
        Route::get('/me', [LearnerAuthController::class, 'me']);
        Route::post('/auth/logout', [LearnerAuthController::class, 'logout']);
        Route::post('/redeem', [LearnerRedemptionController::class, 'redeem']);
        // What this learner can open, and the codes of theirs still waiting on a course.
        Route::get('/my-courses', [LearnerMyCoursesController::class, 'index']);
        // Free courses skip the code entirely — one click enrolls the signed-in learner.
        Route::post('/courses/{slug}/enroll', [LearnerRedemptionController::class, 'enrollFree'])->where('slug', '[a-z0-9-]+');
        Route::get('/courses/{slug}/content', [LearnerPlayerController::class, 'content'])->where('slug', '[a-z0-9-]+');
        Route::get('/courses/{slug}/certificate', [LearnerPlayerController::class, 'certificate'])->where('slug', '[a-z0-9-]+');
        Route::get('/lessons/{id}/playback', [LearnerPlayerController::class, 'playback']);
        Route::get('/lessons/{id}/quiz', [LearnerQuizController::class, 'show']);
        Route::post('/lessons/{id}/quiz/start', [LearnerQuizController::class, 'start']);
        Route::put('/lessons/{id}/quiz/answers', [LearnerQuizController::class, 'save']);
        Route::post('/lessons/{id}/quiz/submit', [LearnerQuizController::class, 'submit']);
        Route::get('/lessons/{id}/quiz/attempts/{attempt}', [LearnerQuizController::class, 'review'])->whereUuid('attempt');
        Route::post('/lessons/{id}/quiz/files', [LearnerQuizController::class, 'addFile']);
        Route::get('/lessons/{id}/quiz/files/{file}', [LearnerQuizController::class, 'file'])->whereUuid('file');
        Route::delete('/lessons/{id}/quiz/files/{file}', [LearnerQuizController::class, 'removeFile'])->whereUuid('file');
        Route::post('/lessons/{id}/progress', [LearnerPlayerController::class, 'progress']);

        // Checkout & orders (docs/lms/10). The main way a paid course is bought: place an order,
        // transfer the money outside the app, upload the receipt, watch the status page. Codes are
        // untouched above — a course can offer either door, or both.
        Route::get('/checkout/{slug}', [LearnerCheckoutController::class, 'show'])->where('slug', '[a-z0-9-]+');
        // What a coupon takes off, before the order is placed. A tighter ceiling than reading, on both
        // routes that answer whether a code is real, so codes cannot be found by trying them.
        Route::middleware('throttle:learn-coupon')->group(function () {
            Route::post('/checkout/{slug}/coupon', [LearnerCheckoutController::class, 'coupon'])->where('slug', '[a-z0-9-]+');
            Route::post('/courses/{slug}/orders', [LearnerCheckoutController::class, 'store'])->where('slug', '[a-z0-9-]+');
        });

        // The buyer's bookshelf (docs/lms/11): what they own, the download links for it, the
        // one-click claim on a free book, and the book twin of the course checkout. `/checkout/book`
        // is a literal segment and precedes nothing — the course checkout's {slug} is constrained to
        // lowercase-and-dashes, which 'book/xyz' cannot match anyway.
        Route::get('/library', [LearnerProductController::class, 'library']);
        Route::get('/products/{slug}/access', [LearnerProductController::class, 'access'])->where('slug', '[a-z0-9-]+');
        Route::post('/products/{slug}/claim', [LearnerProductController::class, 'claim'])->where('slug', '[a-z0-9-]+');
        Route::get('/checkout/book/{slug}', [LearnerCheckoutController::class, 'showProduct'])->where('slug', '[a-z0-9-]+');
        Route::post('/products/{slug}/orders', [LearnerCheckoutController::class, 'storeProduct'])->where('slug', '[a-z0-9-]+');
        // Orders are addressed by their human-quotable number (ORD-000123), not their uuid: it is
        // what the learner sees, screenshots and reads out on the phone.
        Route::get('/orders', [LearnerCheckoutController::class, 'index']);
        Route::get('/orders/{number}', [LearnerCheckoutController::class, 'showOrder'])->where('number', '[A-Za-z0-9-]+');
        Route::post('/orders/{number}/method', [LearnerCheckoutController::class, 'chooseMethod'])->where('number', '[A-Za-z0-9-]+');
        Route::post('/orders/{number}/receipt', [LearnerCheckoutController::class, 'uploadReceipt'])->where('number', '[A-Za-z0-9-]+');
        Route::post('/orders/{number}/cancel', [LearnerCheckoutController::class, 'cancel'])->where('number', '[A-Za-z0-9-]+');

        // The learner's own alert feed — receipt received / approved / rejected with the reason.
        Route::get('/notifications', [LearnerNotificationController::class, 'index']);
        Route::post('/notifications/read', [LearnerNotificationController::class, 'markAllRead']);
    });
});

/*
| LMS media delivery (docs/lms/04). PUBLIC but gated by Laravel's `signed` middleware: the url is
| minted only after the API authorised the caller (upload = course.manage, playback = an enrollment
| check), so the signature is the authorisation. On an S3 disk `raw`/`stream` are never used (the
| client talks to object storage directly); `hls` rewrites a playlist's segment URIs to signed urls
| server-side and IS used on both drivers. Named for URL::signedRoute.
*/
Route::middleware('signed')->group(function () {
    Route::put('/lms/media/raw', [MediaDeliveryController::class, 'raw'])->name('lms.media.raw');
    Route::get('/lms/media/stream', [MediaDeliveryController::class, 'stream'])->name('lms.media.stream');
    Route::get('/lms/media/hls', [MediaDeliveryController::class, 'hls'])->name('lms.media.hls');
});

/*
| Authenticated API. `auth:sanctum` establishes identity; `tenant.context`
| (TenantContextMiddleware) then sets the three app.* GUCs transaction-locally for the
| rest of the request, so RLS scopes every query. Capability checks (Gate::authorize) are
| applied per endpoint on top of the RLS backstop.
*/
Route::middleware(['auth:sanctum', 'tenant.context'])->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    // The web error page reports the browser-side exception behind it (logged only, never stored).
    Route::middleware('throttle:20,1')->post('/client-errors', [ClientErrorController::class, 'store']);
    Route::patch('/auth/locale', [AuthController::class, 'setLocale']);
    // The signed-in user changes their own password (current one required).
    Route::post('/auth/password', [AuthController::class, 'changePassword']);

    // Super Admin platform actions (§4.4) + academy onboarding/lifecycle (Sprint 3 §7).
    // Capability Gates live in the controllers; RLS is the database backstop. Suspending is the
    // everyday off-switch; a client is deleted with POST /admin/clients/{id}/trash (it can be restored)
    // and wiped for good with DELETE /admin/clients/{id} — both academy.delete.
    // Platform dashboard — Super Admin landing KPIs + recent activity (academy.read).
    Route::get('/admin/dashboard', [DashboardController::class, 'index']);

    Route::get('/admin/academy-types', [AcademyController::class, 'types']);
    Route::get('/admin/academies', [AcademyController::class, 'index']);
    Route::post('/admin/academies', [AcademyController::class, 'store']);
    Route::get('/admin/academies/{id}', [AcademyController::class, 'show']);
    Route::patch('/admin/academies/{id}', [AcademyController::class, 'update']);
    Route::post('/admin/academies/{id}/suspend', [AcademyController::class, 'suspend']);
    Route::post('/admin/academies/{id}/reactivate', [AcademyController::class, 'reactivate']);
    Route::get('/admin/academies/{id}/owner', [AcademyController::class, 'getOwner']);
    Route::patch('/admin/academies/{id}/owner', [AcademyController::class, 'updateOwner']);
    Route::post('/admin/academies/{id}/owner', [AcademyController::class, 'provisionOwner']);
    Route::post('/admin/academies/{id}/enter', [AcademyController::class, 'enter']);
    Route::post('/admin/academies/exit', [AcademyController::class, 'exit']);

    // Per-academy plan & add-on assignment (Sprint 9 §8, plan.manage — Super Admin). Changing
    // a plan or granting/revoking an add-on is audited; gating from it is enforced by
    // App\Support\Entitlement / the `entitled:` middleware.
    Route::get('/admin/academies/{id}/addons', [AcademyController::class, 'addOns']);
    Route::post('/admin/academies/{id}/plan', [AcademyController::class, 'setPlan']);
    Route::post('/admin/academies/{id}/addons', [AcademyController::class, 'setAddOn']);

    // Per-academy SaaS subscription lifecycle (Platform↔Academy billing, academy_billing.manage —
    // Super Admin). Trial window, activation/period, snapshot total cost. The owner reads their
    // OWN subscription for the dashboard via GET /my-subscription (no special capability).
    Route::get('/admin/academies/{id}/subscription', [AcademySubscriptionController::class, 'show']);
    Route::put('/admin/academies/{id}/subscription', [AcademySubscriptionController::class, 'update']);
    Route::post('/admin/academies/{id}/subscription/trial/extend', [AcademySubscriptionController::class, 'extendTrial']);
    Route::post('/admin/academies/{id}/subscription/activate', [AcademySubscriptionController::class, 'activate']);
    Route::get('/my-subscription', [AcademySubscriptionController::class, 'mySummary']);

    // Client-first Super Admin surface (R1, docs/superadmin-modules/04-CLIENT-FIRST-REDESIGN):
    // the cross-tenant client directory (module chips per client) and the per-module subscription
    // lifecycle — THE one writer for module on/off / plan / trial / activate / pause. The legacy
    // /admin/academies/* endpoints above stay as aliases and write through the same engine.
    Route::get('/admin/clients', [ClientController::class, 'index']);
    Route::post('/admin/clients', [ClientController::class, 'store']); // WhatsApp-only external client (M-CLI-2)
    Route::get('/admin/clients/{id}', [ClientController::class, 'show']);
    Route::delete('/admin/clients/{id}', [ClientController::class, 'destroy']); // permanent wipe — name-confirmed
    Route::post('/admin/clients/{id}/trash', [ClientController::class, 'trash'])->whereUuid('id'); // delete that can be undone
    Route::post('/admin/clients/{id}/restore', [ClientController::class, 'restore'])->whereUuid('id');
    Route::put('/admin/clients/{id}/profile', [ClientController::class, 'updateProfile']); // Quran academy ↔ centre (+ preset)
    Route::post('/admin/clients/{id}/modules/{module}/subscription', [ClientController::class, 'enableModule']);
    Route::put('/admin/clients/{id}/modules/{module}/subscription', [ClientController::class, 'updateModule']);
    Route::put('/admin/clients/{id}/modules/{module}/features', [ClientController::class, 'updateModuleFeatures']);
    Route::post('/admin/clients/{id}/modules/{module}/subscription/trial', [ClientController::class, 'extendTrial']);
    Route::post('/admin/clients/{id}/modules/{module}/subscription/activate', [ClientController::class, 'activateModule']);
    Route::post('/admin/clients/{id}/modules/{module}/subscription/renew', [ClientController::class, 'renewModule']); // once per reference
    Route::post('/admin/clients/{id}/modules/{module}/subscription/pause', [ClientController::class, 'pauseModule']);
    Route::post('/admin/clients/{id}/modules/{module}/subscription/end', [ClientController::class, 'endModule']);

    // Payments → XPay provisioning. The Super Admin holds the client's card-gateway keys; the client
    // never sees them (reads return last-4 tails only). Activating here is what puts the "Pay by
    // card" option on that client's public invoices.
    Route::get('/admin/clients/{id}/payments/xpay', [ClientPaymentController::class, 'showXpay']);
    Route::put('/admin/clients/{id}/payments/xpay', [ClientPaymentController::class, 'updateXpay']);
    // Super Admin → client → AI: the client's Claude model, its monthly cap and what it has spent
    // (ClientAiController). The platform-wide list of this month's spend is /admin/ai/usage.
    Route::get('/admin/clients/{id}/ai', [ClientAiController::class, 'show'])->whereUuid('id');
    Route::put('/admin/clients/{id}/ai', [ClientAiController::class, 'update'])->whereUuid('id');
    Route::get('/admin/ai/usage', [ClientAiController::class, 'usage']);
    Route::post('/admin/clients/{id}/payments/xpay/test', [ClientPaymentController::class, 'testXpay']);

    // Domains → the addresses a client answers on (docs/custom-domains). Adding one is a platform
    // decision, not a client setting: it costs a DNS conversation and a certificate, and a host is
    // unique platform-wide. `verify` only re-runs the DNS check — nothing here issues a certificate,
    // which needs root and happens in a cron drop-in instead.
    Route::get('/admin/clients/{id}/domains', [ClientDomainController::class, 'index']);
    Route::post('/admin/clients/{id}/domains', [ClientDomainController::class, 'store']);
    Route::post('/admin/clients/{id}/domains/{domainId}/verify', [ClientDomainController::class, 'verify']);
    Route::post('/admin/clients/{id}/domains/{domainId}/primary', [ClientDomainController::class, 'primary']);
    Route::delete('/admin/clients/{id}/domains/{domainId}', [ClientDomainController::class, 'destroy']);

    // The client's logo (academy.configure). Upload replaces the file AND rewrites
    // academies.brand_logo_url, which is the one column every branded surface already reads — the
    // client's sign-in page, their subdomain and their learner site all follow from this write.
    Route::post('/admin/academies/{id}/logo', [AcademyLogoController::class, 'upload']);
    Route::delete('/admin/academies/{id}/logo', [AcademyLogoController::class, 'remove']);

    // Per-academy WhatsApp automation config (automation.manage — Super Admin). The Wasender token
    // is stored encrypted and never returned; toggles gate the scheduled automation jobs.
    Route::get('/admin/academies/{id}/automation', [AcademyAutomationController::class, 'show']);
    Route::put('/admin/academies/{id}/automation', [AcademyAutomationController::class, 'update']);
    Route::post('/admin/academies/{id}/automation/token', [AcademyAutomationController::class, 'setToken']);
    Route::delete('/admin/academies/{id}/automation/token', [AcademyAutomationController::class, 'clearToken']);
    Route::post('/admin/academies/{id}/automation/test', [AcademyAutomationController::class, 'test']);
    Route::get('/admin/academies/{id}/automation/log', [AcademyAutomationController::class, 'log']);

    // Self-hosted WhatsApp gateway session lifecycle (automation.manage — Super Admin). Connect mints
    // a gateway session + returns the first QR; the panel polls /qr until /status flips to connected.
    Route::post('/admin/academies/{id}/whatsapp/connect', [AcademyAutomationController::class, 'whatsappConnect']);
    Route::get('/admin/academies/{id}/whatsapp/qr', [AcademyAutomationController::class, 'whatsappQr']);
    Route::get('/admin/academies/{id}/whatsapp/status', [AcademyAutomationController::class, 'whatsappStatus']);
    Route::post('/admin/academies/{id}/whatsapp/logout', [AcademyAutomationController::class, 'whatsappLogout']);
    // Manual test send + number-on-WhatsApp check (Super Admin sanity tools).
    Route::post('/admin/academies/{id}/whatsapp/send-test', [AcademyAutomationController::class, 'whatsappSendTest']);
    Route::post('/admin/academies/{id}/whatsapp/check', [AcademyAutomationController::class, 'whatsappCheck']);

    // External WhatsApp API access (docs/whatsapp-api): per-academy API keys + a shareable, expiring
    // public QR-connect link the admin hands to the client. Keys are shown in plaintext once, at create.
    Route::get('/admin/academies/{id}/api-keys', [AcademyAutomationController::class, 'listApiKeys']);
    Route::post('/admin/academies/{id}/api-keys', [AcademyAutomationController::class, 'createApiKey']);
    Route::delete('/admin/academies/{id}/api-keys/{keyId}', [AcademyAutomationController::class, 'revokeApiKey']);
    Route::post('/admin/academies/{id}/connect-link', [AcademyAutomationController::class, 'createConnectLink']);

    // WhatsApp group alerts (automation.manage — Super Admin): link the client's staff groups
    // ("Supervision", "Accounting") to the alerts each should receive, test delivery into a group,
    // and read what was sent and whether it arrived. Delivery itself is `whatsapp:group-alerts`.
    Route::get('/admin/academies/{id}/whatsapp/groups', [WhatsAppGroupController::class, 'index']);
    Route::get('/admin/academies/{id}/whatsapp/groups/available', [WhatsAppGroupController::class, 'available']);
    Route::post('/admin/academies/{id}/whatsapp/groups', [WhatsAppGroupController::class, 'store']);
    Route::put('/admin/academies/{id}/whatsapp/groups/{groupId}', [WhatsAppGroupController::class, 'update'])->whereUuid('groupId');
    Route::delete('/admin/academies/{id}/whatsapp/groups/{groupId}', [WhatsAppGroupController::class, 'destroy'])->whereUuid('groupId');
    Route::post('/admin/academies/{id}/whatsapp/groups/{groupId}/test', [WhatsAppGroupController::class, 'test'])->whereUuid('groupId');
    Route::get('/admin/academies/{id}/whatsapp/groups/{groupId}/alerts', [WhatsAppGroupController::class, 'alerts'])->whereUuid('groupId');

    // Plan gating surface for the UI (Sprint 9 §8). Resolved capabilities + limits for the
    // current academy; authenticated, no special capability.
    Route::get('/entitlements', [EntitlementController::class, 'index']);

    // Audit log read UI (Sprint 9 §5). audit.read required; `audit.full` (PRO/add-on) unlocks
    // full history, BASIC is depth-limited to 30 days inside the controller.
    Route::get('/audit', [AuditController::class, 'index']);

    // Cross-tenant user management (Super Admin, user.read_platform). Reads go through audited
    // SECURITY DEFINER functions; writes run inside the target user's academy context. Role
    // changes additionally require role.assign (checked in the controller).
    Route::get('/admin/users', [UserController::class, 'index']);
    Route::get('/admin/users/{id}', [UserController::class, 'show']);
    Route::post('/admin/users/{id}/deactivate', [UserController::class, 'deactivate']);
    Route::post('/admin/users/{id}/reactivate', [UserController::class, 'reactivate']);
    Route::post('/admin/users/{id}/reset-password', [UserController::class, 'resetPassword']);
    Route::post('/admin/users/{id}/roles', [UserController::class, 'setRole']);

    // Cross-academy Super Admin overview pages (sidebar): automation status (automation.manage).
    // Inline actions reuse the per-academy endpoints above. (The money overviews live under
    // /admin/finance — the accounts book.)
    Route::get('/admin/automation', [AcademyAutomationController::class, 'overview']);
    Route::get('/admin/automation/activity', [AcademyAutomationController::class, 'activity']);
    // Self-hosted gateway health + live rate-limit settings (System tab).
    Route::get('/admin/automation/gateway/health', [AcademyAutomationController::class, 'gatewayHealth']);
    Route::get('/admin/automation/gateway/settings', [AcademyAutomationController::class, 'gatewaySettings']);
    Route::put('/admin/automation/gateway/settings', [AcademyAutomationController::class, 'updateGatewaySettings']);

    // Super Admin video oversight — Tier 1 (read-only governance for the self-hosted video
    // platform; archive/video-platform/docs/08-ROOM-ACCESS-AND-MONITORING). Each route is gated by
    // platform.manage in the controller; the cross-tenant reads go through the audited
    // SECURITY DEFINER hatches (app.admin_video_stats / app.admin_video_audit).
    Route::get('/admin/video/usage', [VideoOversightController::class, 'usage']);
    Route::get('/admin/video/compliance', [VideoOversightController::class, 'compliance']);
    Route::get('/admin/video/health', [VideoOversightController::class, 'health']);
    Route::get('/admin/video/plans', [VideoOversightController::class, 'plans']);
    // Per-academy video governance (Tier 2): detail, per-room logs, and the access write
    // (activate/deactivate/trial/tier) — the academies.video_access override.
    Route::get('/admin/video/academies/{id}', [VideoOversightController::class, 'academy']);
    Route::get('/admin/video/academies/{id}/rooms/{roomId}/logs', [VideoOversightController::class, 'roomLogs']);
    Route::post('/admin/video/academies/{id}/access', [VideoOversightController::class, 'setAccess']);

    // Super Admin LMS oversight (docs/lms) — the course-platform twin of the video block above.
    // Reads go through the audited SECURITY DEFINER hatches (app.admin_lms_stats / _academy / _audit);
    // the writes are the LMS-only control surface (caps, public site handle, course & learner
    // moderation) — module subscriptions stay the client page's job. All gated by platform.manage.
    Route::get('/admin/lms/usage', [LmsOversightController::class, 'usage']);
    Route::get('/admin/lms/activity', [LmsOversightController::class, 'activity']);
    Route::get('/admin/lms/links', [LmsOversightController::class, 'links']);
    Route::get('/admin/lms/academies/{id}', [LmsOversightController::class, 'academy']);
    Route::post('/admin/lms/academies/{id}/limits', [LmsOversightController::class, 'setLimits']);
    Route::post('/admin/lms/academies/{id}/sales', [LmsOversightController::class, 'setSales']);
    Route::put('/admin/lms/academies/{id}/subdomain', [LmsOversightController::class, 'setSubdomain']);
    Route::post('/admin/lms/academies/{id}/courses/{courseId}/status', [LmsOversightController::class, 'setCourseStatus']);
    Route::post('/admin/lms/academies/{id}/learners/{learnerId}/status', [LmsOversightController::class, 'setLearnerStatus']);

    // Maintenance (Super Admin, platform.manage): the repair commands for ONE client, from its own
    // page — list what a tool would do, then apply it. See App\Support\ClientTools for what is offered.
    Route::get('/admin/clients/{id}/activity', [ClientActivityController::class, 'index'])->whereUuid('id'); // what the platform did to it
    Route::get('/admin/clients/{id}/tools', [ClientToolController::class, 'index'])->whereUuid('id');
    Route::post('/admin/clients/{id}/tools/{tool}', [ClientToolController::class, 'run'])->whereUuid('id');

    // Deleted (Super Admin, platform.manage): everything this client deleted, and restoring what can
    // come back — a preview runs the restore and rolls it back. See App\Support\ClientDeleted.
    Route::get('/admin/clients/{id}/deleted', [ClientDeletedController::class, 'index'])->whereUuid('id');
    Route::post('/admin/clients/{id}/deleted/{kind}/{item}/restore', [ClientDeletedController::class, 'restore'])->whereUuid(['id', 'item']);

    // System health (Super Admin, platform.manage): is the machine running (cron, queue, scheduled
    // jobs, WhatsApp gateway), which clients need stepping in for, and retry / dismiss a dead job.
    Route::get('/admin/system/health', [SystemHealthController::class, 'health']);
    Route::get('/admin/system/attention', [SystemHealthController::class, 'attention']);
    Route::post('/admin/system/failed-jobs/{uuid}/retry', [SystemHealthController::class, 'retry'])->whereUuid('uuid');
    Route::delete('/admin/system/failed-jobs/{uuid}', [SystemHealthController::class, 'forget'])->whereUuid('uuid');

    // Platform settings + feature flags (Super Admin, platform.manage). A disabled flag is a
    // kill-switch consulted by Entitlement::resolve — it removes a capability platform-wide.
    Route::get('/admin/feature-flags', [SettingsController::class, 'flags']);
    Route::patch('/admin/feature-flags/{key}', [SettingsController::class, 'updateFlag']);
    Route::get('/admin/settings', [SettingsController::class, 'settings']);
    Route::patch('/admin/settings', [SettingsController::class, 'updateSettings']);

    // In-app help (apps/web/src/content/help). The text ships with the web app; the server holds the
    // videos (`help_videos`, platform-level) and tells a new academy's dashboard how far its first
    // steps got. Reading is for every signed-in user; attaching a video is platform.manage.
    Route::get('/help/videos', [HelpController::class, 'videos']);
    Route::get('/help/onboarding', [HelpController::class, 'onboarding']);
    Route::post('/admin/help-videos/upload-url', [HelpVideoController::class, 'createUpload']);
    Route::put('/admin/help-videos/{slot}', [HelpVideoController::class, 'update']);
    Route::delete('/admin/help-videos/{slot}', [HelpVideoController::class, 'destroy']);

    // Support requests (2026-11-21): each academy's problems and change requests, and our answers.
    // The academy's side is support.manage on its own rows; the inbox is platform.manage over every
    // client. See App\Support\SupportRequests for what each status means.
    Route::get('/support/requests', [SupportRequestController::class, 'index']);
    Route::get('/support/summary', [SupportRequestController::class, 'summary']);
    Route::middleware('throttle:20,1')->post('/support/requests', [SupportRequestController::class, 'store']);
    Route::get('/support/requests/{id}', [SupportRequestController::class, 'show'])->whereUuid('id');
    Route::middleware('throttle:30,1')->post('/support/requests/{id}/messages', [SupportRequestController::class, 'reply'])->whereUuid('id');
    Route::post('/support/requests/{id}/withdraw', [SupportRequestController::class, 'withdraw'])->whereUuid('id');
    Route::get('/admin/support', [SupportInboxController::class, 'index']);
    Route::get('/admin/support/summary', [SupportInboxController::class, 'summary']);
    Route::post('/admin/support', [SupportInboxController::class, 'store']);
    Route::get('/admin/support/{id}', [SupportInboxController::class, 'show'])->whereUuid('id');
    Route::post('/admin/support/{id}/messages', [SupportInboxController::class, 'respond'])->whereUuid('id');
    Route::patch('/admin/support/{id}', [SupportInboxController::class, 'update'])->whereUuid('id');

    // متابعة المهام (task.manage): the office's shared list of what it has to come back to.
    Route::get('/tasks', [AcademyTaskController::class, 'index']);
    Route::get('/tasks/summary', [AcademyTaskController::class, 'summary']);
    Route::post('/tasks', [AcademyTaskController::class, 'store']);
    Route::patch('/tasks/{id}', [AcademyTaskController::class, 'update'])->whereUuid('id');
    Route::post('/tasks/{id}/done', [AcademyTaskController::class, 'done'])->whereUuid('id');
    Route::post('/tasks/{id}/reopen', [AcademyTaskController::class, 'reopen'])->whereUuid('id');
    Route::delete('/tasks/{id}', [AcademyTaskController::class, 'destroy'])->whereUuid('id');

    // Marketing demo requests (Super Admin, platform.manage) — the inbox behind the public form on
    // acadmyq.com. Platform-scoped: these prospects belong to no academy, which is exactly why they
    // cannot live in an academy's own `crm_leads` pipeline.
    Route::get('/admin/demo-slots', [DemoSlotController::class, 'manage']);
    Route::post('/admin/demo-slots', [DemoSlotController::class, 'change']);
    Route::get('/admin/demo-bookings', [AdminDemoBookingController::class, 'index']);
    Route::post('/admin/demo-bookings', [AdminDemoBookingController::class, 'store']);
    Route::post('/admin/demo-bookings/{id}/move', [AdminDemoBookingController::class, 'move'])->whereUuid('id');
    Route::post('/admin/demo-bookings/{id}/cancel', [AdminDemoBookingController::class, 'cancel'])->whereUuid('id');
    Route::put('/admin/demo-bookings/{id}/link', [AdminDemoBookingController::class, 'link'])->whereUuid('id');
    // Acadmyq's own WhatsApp number, which confirms and reminds about those bookings (automation.manage).
    Route::get('/admin/platform-whatsapp', [AdminDemoBookingController::class, 'whatsapp']);
    Route::post('/admin/platform-whatsapp/connect', [AdminDemoBookingController::class, 'connect']);
    Route::post('/admin/platform-whatsapp/logout', [AdminDemoBookingController::class, 'logout']);
    Route::put('/admin/platform-whatsapp/notify', [AdminDemoBookingController::class, 'notify']);
    Route::post('/admin/platform-whatsapp/test', [AdminDemoBookingController::class, 'test']);
    Route::get('/admin/demo-requests', [AdminDemoRequestController::class, 'index']);
    Route::patch('/admin/demo-requests/{id}', [AdminDemoRequestController::class, 'update'])->whereUuid('id');

    // Sales (Super Admin, platform.manage) — our own pipeline: the leads who write to us about
    // buying Acadmyq, their stage, follow-up date and timeline, and the trial account opened for
    // each one (a demo academy under their own name, built on the queue — see TrialAcademies).
    Route::get('/admin/sales/leads', [SalesLeadController::class, 'index']);
    Route::post('/admin/sales/leads', [SalesLeadController::class, 'store']);
    Route::get('/admin/sales/leads/{id}', [SalesLeadController::class, 'show'])->whereUuid('id');
    Route::patch('/admin/sales/leads/{id}', [SalesLeadController::class, 'update'])->whereUuid('id');
    Route::delete('/admin/sales/leads/{id}', [SalesLeadController::class, 'destroy'])->whereUuid('id');
    Route::post('/admin/sales/leads/{id}/events', [SalesLeadController::class, 'addEvent'])->whereUuid('id');
    Route::post('/admin/sales/leads/{id}/trial', [SalesLeadController::class, 'openTrial'])->whereUuid('id');
    Route::delete('/admin/sales/leads/{id}/trial', [SalesLeadController::class, 'deleteTrial'])->whereUuid('id');

    // Accounts (Super Admin, platform.manage) — the platform's ONE money book since 2026-11-08:
    // every client that pays the owner (a platform client links to its academy), its agreement
    // (monthly / 3 / 6 months / yearly / one payment + yearly support / outright), the deals that
    // carry the money, the payments and the proofs clients upload from their pay link. See
    // FinanceLedger (the arithmetic) and PlatformAccounts (agreements, the academy link).
    Route::get('/admin/finance/overview', FinanceOverviewController::class);
    Route::get('/admin/finance/dues', [FinanceDuesController::class, 'index']);
    Route::post('/admin/finance/reminders/test', [FinanceDuesController::class, 'testReminder']);
    Route::get('/admin/finance/submissions/{id}/screenshot', [FinanceSubmissionController::class, 'screenshot'])->whereUuid('id');
    Route::post('/admin/finance/submissions/{id}/approve', [FinanceSubmissionController::class, 'approve'])->whereUuid('id');
    Route::post('/admin/finance/submissions/{id}/reject', [FinanceSubmissionController::class, 'reject'])->whereUuid('id');
    Route::get('/admin/clients/{id}/account', [FinanceClientController::class, 'forAcademy'])->whereUuid('id');
    Route::put('/admin/clients/{id}/agreement', [FinanceClientController::class, 'agreementForAcademy'])->whereUuid('id');
    Route::get('/admin/finance/clients', [FinanceClientController::class, 'index']);
    Route::get('/admin/finance/clients/all', [FinanceClientController::class, 'all']);
    Route::post('/admin/finance/clients', [FinanceClientController::class, 'store']);
    Route::patch('/admin/finance/clients/{id}', [FinanceClientController::class, 'update'])->whereUuid('id');
    Route::delete('/admin/finance/clients/{id}', [FinanceClientController::class, 'destroy'])->whereUuid('id');
    Route::get('/admin/finance/clients/{id}', [FinanceClientController::class, 'show'])->whereUuid('id');
    Route::put('/admin/finance/clients/{id}/agreement', [FinanceClientController::class, 'agreement'])->whereUuid('id');
    Route::post('/admin/finance/clients/{id}/payments', [FinanceClientController::class, 'receive'])->whereUuid('id');
    Route::get('/admin/finance/deals', [FinanceDealController::class, 'index']);
    Route::post('/admin/finance/deals', [FinanceDealController::class, 'store']);
    Route::get('/admin/finance/deals/{id}', [FinanceDealController::class, 'show'])->whereUuid('id');
    Route::patch('/admin/finance/deals/{id}', [FinanceDealController::class, 'update'])->whereUuid('id');
    Route::delete('/admin/finance/deals/{id}', [FinanceDealController::class, 'destroy'])->whereUuid('id');
    Route::put('/admin/finance/deals/{id}/schedule', [FinanceDealController::class, 'replaceSchedule'])->whereUuid('id');
    Route::post('/admin/finance/deals/{id}/payments', [FinanceDealController::class, 'storePayment'])->whereUuid('id');
    Route::get('/admin/finance/payments', [FinancePaymentController::class, 'index']);
    Route::delete('/admin/finance/payments/{id}', [FinancePaymentController::class, 'destroy'])->whereUuid('id');

    // The company itself (Super Admin, platform.manage): our own people and salaries, what we spend and
    // what each client costs to run, tasks written by hand, what was put off or handed over, and the
    // how-to notes. One read; every write answers with it. See App\Services\CompanyDesk.
    Route::get('/admin/company', [CompanyController::class, 'show']);
    // The panel's own assistant: Claude reading these same pages for the Super Admin. Read only.
    Route::post('/admin/assistant/ask', PlatformAssistantController::class)->middleware('throttle:20,1');
    Route::get('/admin/company/rates', [ExchangeRateController::class, 'platform']);
    Route::post('/admin/company/members', [CompanyController::class, 'storeMember']);
    Route::patch('/admin/company/members/{id}', [CompanyController::class, 'updateMember'])->whereUuid('id');
    Route::post('/admin/company/members/{id}/salaries', [CompanyController::class, 'paySalary'])->whereUuid('id');
    Route::delete('/admin/company/salaries/{id}', [CompanyController::class, 'unpaySalary'])->whereUuid('id');
    Route::post('/admin/company/expenses', [CompanyController::class, 'storeExpense']);
    Route::post('/admin/company/expenses/{id}/remove', [CompanyController::class, 'removeExpense'])->whereUuid('id');
    Route::put('/admin/company/client-costs/{id}', [CompanyController::class, 'setClientCost'])->whereUuid('id');
    Route::post('/admin/company/tasks', [CompanyController::class, 'storeTask']);
    Route::patch('/admin/company/tasks/{id}', [CompanyController::class, 'updateTask'])->whereUuid('id');
    Route::put('/admin/company/marks', [CompanyController::class, 'mark']);
    Route::post('/admin/company/guides', [CompanyController::class, 'storeGuide']);
    Route::put('/admin/company/guides/{id}', [CompanyController::class, 'updateGuide'])->whereUuid('id');
    Route::delete('/admin/company/guides/{id}', [CompanyController::class, 'destroyGuide'])->whereUuid('id');

    // Role ⇄ capability editor (Super Admin, platform.manage). Rewrites the role_permissions
    // catalog; a SUPER_ADMIN lockout guard + full before/after audit protect the blast radius.
    Route::get('/admin/roles', [RoleController::class, 'index']);
    Route::patch('/admin/roles/{role}/permissions', [RoleController::class, 'setPermissions']);

    // Plan & add-on catalog CRUD (Super Admin, plan.manage).
    Route::get('/admin/capabilities', [PlanController::class, 'capabilities']);
    Route::get('/admin/plans', [PlanController::class, 'index']);
    Route::post('/admin/plans', [PlanController::class, 'store']);
    Route::patch('/admin/plans/{id}', [PlanController::class, 'update']);
    Route::post('/admin/add-ons', [PlanController::class, 'storeAddOn']);
    Route::patch('/admin/add-ons/{id}', [PlanController::class, 'updateAddOn']);

    // Per-academy report-field configuration (report_field.manage; Owner or Super Admin).
    // Reading the academy's fields is always available; CREATING or EDITING a custom field is
    // a PRO capability (`report_field.custom`) — BASIC academies keep the core seeded set but
    // get a 402-upgrade (not a 403) when they try to add/customise one (Sprint 9 §4, AC-9.1).
    Route::get('/academies/{id}/report-fields', [ReportFieldController::class, 'index']);
    // Permission (`can:`) is checked BEFORE entitlement (`entitled:`) so the layers stay
    // ordered: a not-permitted caller gets 403 forbidden, and only a permitted-but-not-entitled
    // one falls through to the 402 upgrade (AC-9.5 / TC-9.6).
    Route::middleware(['can:report_field.manage', 'entitled:report_field.custom'])->group(function () {
        Route::post('/academies/{id}/report-fields', [ReportFieldController::class, 'store']);
        Route::patch('/academies/{id}/report-fields/{fieldId}', [ReportFieldController::class, 'update']);
    });
    Route::delete('/academies/{id}/report-fields/{fieldId}', [ReportFieldController::class, 'destroy']);

    // People: Guardians, Students & Teachers (Sprint 4 §8). Every route is capability-gated
    // (Gate::authorize) and tenant-scoped by RLS; lists are server-driven via App\Support\DataTable.
    // The team logins behind every list's "Done by" column and filter (owners, supervisors, staff).
    Route::get('/team/actors', [TeamActorController::class, 'index']);
    Route::get('/team/handover', [TeamActorController::class, 'handoverOwners']);
    Route::get('/team/actors/{userId}/handover', [TeamActorController::class, 'handoverCounts']);
    Route::post('/team/actors/{userId}/handover', [TeamActorController::class, 'handover']);

    Route::get('/guardians', [GuardianController::class, 'index']);
    Route::post('/guardians', [GuardianController::class, 'store']);
    Route::get('/guardians/{id}', [GuardianController::class, 'show']);
    Route::patch('/guardians/{id}', [GuardianController::class, 'update']);
    Route::post('/guardians/{id}/deactivate', [GuardianController::class, 'deactivate']);
    Route::delete('/guardians/{id}', [GuardianController::class, 'destroy']);
    Route::post('/guardians/{id}/reactivate', [GuardianController::class, 'reactivate']);
    // A family paused for a while, and the way back (docs/groups/01-ACCOUNTING.md).
    Route::get('/guardians/{id}/advance-dues', [GuardianController::class, 'advanceDues'])->whereUuid('id');
    Route::get('/guardians/{id}/removal-dues', [GuardianController::class, 'removalDues'])->whereUuid('id');
    Route::post('/guardians/{id}/currency', [GuardianController::class, 'changeCurrency'])->whereUuid('id');
    Route::post('/guardians/{id}/suspend', [GuardianController::class, 'suspend']);
    Route::post('/guardians/{id}/resume', [GuardianController::class, 'resume']);
    // The family's private page link (`/p/{token}`): read, make / replace, switch off, WhatsApp it.
    Route::get('/guardians/{id}/portal', [GuardianPortalController::class, 'show']);
    Route::post('/guardians/{id}/portal', [GuardianPortalController::class, 'issue']);
    Route::delete('/guardians/{id}/portal', [GuardianPortalController::class, 'revoke']);
    Route::post('/guardians/{id}/portal/send', [GuardianPortalController::class, 'send']);
    // الواجبات والمواد — homework and study material a teacher hands a student or a group; the parent
    // reads them on `/p/{token}`. A TEACHER is confined to their own students and groups.
    Route::get('/study-items', [StudyItemController::class, 'index']);
    Route::post('/study-items', [StudyItemController::class, 'store']);
    Route::patch('/study-items/{id}', [StudyItemController::class, 'update']);
    Route::delete('/study-items/{id}', [StudyItemController::class, 'destroy']);

    Route::get('/students', [StudentController::class, 'index']);
    Route::post('/students', [StudentController::class, 'store']);
    Route::get('/students/{id}', [StudentController::class, 'show']);
    Route::patch('/students/{id}', [StudentController::class, 'update']);
    Route::post('/students/{id}/carry-charges', [StudentController::class, 'carryCharges'])->whereUuid('id');
    Route::post('/students/{id}/deactivate', [StudentController::class, 'deactivate']);
    Route::post('/students/{id}/reactivate', [StudentController::class, 'reactivate']);
    // Owner-facing "remove from the system" — a recoverable soft-delete (design §3.7); the row
    // and its history are retained and restorable via reactivate.
    Route::delete('/students/{id}', [StudentController::class, 'destroy']);
    Route::get('/students/{id}/removal-dues', [StudentController::class, 'removalDues'])->whereUuid('id');
    Route::put('/students/{id}/subscription', [StudentController::class, 'setSubscription']);
    Route::patch('/students/{id}/subscription/price', [StudentController::class, 'changePrice']);
    Route::get('/students/{id}/subscription/reprice-preview', [StudentController::class, 'repricePreview']);
    Route::get('/students/{id}/subscription/month', [StudentController::class, 'month']);
    Route::post('/students/{id}/teacher', [StudentController::class, 'reassignTeacher']);
    Route::put('/students/{id}/teachers', [StudentController::class, 'setTeachers']);
    Route::get('/students/{id}/teacher-history', [StudentController::class, 'teacherHistory']);

    // Staff department catalog — platform-level, managed by Super Admin, readable by all.
    // GET is open to any authenticated user (dropdown); writes are Super Admin only.
    Route::get('/staff-departments', [StaffDepartmentController::class, 'index']);
    Route::post('/admin/staff-departments', [StaffDepartmentController::class, 'store']);
    Route::patch('/admin/staff-departments/{id}', [StaffDepartmentController::class, 'update']);
    Route::delete('/admin/staff-departments/{id}', [StaffDepartmentController::class, 'destroy']);

    // Academy custom roles — the academy composes its own roles from the capability catalog
    // and assigns them to staff. role.manage (RBAC) gates everything; tenant-scoped by RLS
    // (academy_roles / academy_role_permissions).
    //
    // LISTING is free: the staff form needs it to offer the built-in STAFF/SUPERVISOR roles (and
    // whatever custom roles employees already hold) whether or not the client still has the
    // builder. Only BUILDING roles is plan-gated (entitled:custom_roles); role.manage (RBAC)
    // guards each operation either way.
    Route::get('/roles', [AcademyRoleController::class, 'index']);
    Route::middleware('entitled:custom_roles')->group(function () {
        Route::post('/roles', [AcademyRoleController::class, 'store']);
        Route::patch('/roles/{id}', [AcademyRoleController::class, 'update']);
        Route::delete('/roles/{id}', [AcademyRoleController::class, 'destroy']);
        // Edit a shared built-in role (supervisor, accountant, …) for this academy only.
        Route::put('/roles/system/{code}', [AcademyRoleController::class, 'tune']);
        Route::delete('/roles/system/{code}', [AcademyRoleController::class, 'resetTuning']);
    });

    // Staff — non-teaching academy staff (support, accounting, reception, HR, IT, etc.).
    // Capability-gated (staff.read / staff.create / staff.update / staff.deactivate),
    // plan-gated (entitled:staff), and tenant-scoped by RLS.
    Route::middleware('entitled:staff')->group(function () {
        Route::get('/staff', [StaffController::class, 'index']);
        Route::post('/staff', [StaffController::class, 'store']);
        Route::get('/staff/{id}', [StaffController::class, 'show']);
        Route::patch('/staff/{id}', [StaffController::class, 'update']);
        // The employee's sign-in login: create one, change its email/password/role, or switch it off.
        Route::patch('/staff/{id}/login', [StaffController::class, 'updateLogin']);
        Route::post('/staff/{id}/deactivate', [StaffController::class, 'deactivate']);
        Route::post('/staff/{id}/reactivate', [StaffController::class, 'reactivate']);
        // Deleted for good: off the archive too, the record kept (`roster_archive`).
        Route::delete('/staff/{id}', [StaffController::class, 'destroy'])->whereUuid('id');
        // The team's salaries on the salaries page, and the month's "transferred" tick (2026-11-30).
        Route::get('/staff-salaries', [StaffSalaryController::class, 'index']);
        Route::patch('/staff-salaries/{id}/transfer', [StaffSalaryController::class, 'transfer'])->whereUuid('id');
        // A reward or a deduction on an employee's month (أنا مسلم #9).
        Route::post('/staff-salaries/{id}/adjustments', [StaffSalaryController::class, 'addAdjustment'])->whereUuid('id');
        Route::delete('/staff-salaries/adjustments/{adjustmentId}', [StaffSalaryController::class, 'removeAdjustment'])->whereUuid('adjustmentId');
    });

    Route::get('/teachers', [TeacherController::class, 'index']);
    Route::post('/teachers', [TeacherController::class, 'store']);
    Route::get('/teachers/{id}', [TeacherController::class, 'show']);
    Route::patch('/teachers/{id}', [TeacherController::class, 'update']);
    // Set or change a teacher's sign-in login (email + password). Creates one if absent.
    Route::patch('/teachers/{id}/login', [TeacherController::class, 'updateLogin']);
    Route::post('/teachers/{id}/deactivate', [TeacherController::class, 'deactivate']);
    Route::delete('/teachers/{id}', [TeacherController::class, 'destroy']);
    // Back from the archive (`roster_archive`).
    Route::post('/teachers/{id}/reactivate', [TeacherController::class, 'reactivate'])->whereUuid('id');

    // Internal performance reports written ABOUT a teacher (owner/support; teacher_report.manage).
    Route::get('/teachers/{id}/reports', [TeacherReportController::class, 'index']);
    Route::post('/teachers/{id}/reports', [TeacherReportController::class, 'store']);
    Route::delete('/teachers/{id}/reports/{reportId}', [TeacherReportController::class, 'destroy']);
    // When the teacher pressed Enter on each lesson, against its start (teacher.read).
    Route::get('/teachers/{id}/punctuality', [TeacherPunctualityController::class, 'show']);

    // Academy profile settings — name and timezone. Read: invoice.read (all owners).
    // Write: settings.manage (the academy's own switches). The UPDATE uses a
    // SECURITY DEFINER function because the academies table restricts direct writes
    // to Super Admin only (§10).
    Route::get('/academy', [AcademyProfileController::class, 'show']);
    Route::patch('/academy', [AcademyProfileController::class, 'update']);

    // Academy controls (Settings → Controls) — per-academy feature switches, e.g. making
    // lessons read-only for teachers. settings.manage for both read and write.
    Route::get('/academy/settings', [AcademySettingsController::class, 'show']);
    Route::put('/academy/settings', [AcademySettingsController::class, 'update']);

    // Settings → سياسة الحصص: what an absence or a cancellation costs the student and pays the
    // teacher (App\Domain\LessonPolicy). Off until the academy switches it on. settings.manage.
    Route::get('/academy/lesson-policy', [LessonPolicyController::class, 'show']);
    Route::put('/academy/lesson-policy', [LessonPolicyController::class, 'update']);

    // Settings → طريقة التحصيل: bill after the lessons (default) or monthly in advance
    // (App\Services\PrepaidMonthly). settings.manage; issuing also needs invoice.create.
    Route::middleware('entitled:invoicing')->group(function () {
        Route::get('/academy/billing-mode', [BillingModeController::class, 'show']);
        Route::put('/academy/billing-mode', [BillingModeController::class, 'update']);
        Route::get('/academy/billing-mode/preview', [BillingModeController::class, 'preview']);
        Route::post('/academy/billing-mode/issue', [BillingModeController::class, 'issue']);
    });

    // Settings → Export data: every record the academy holds, as sheets for one workbook (built in
    // the browser). Admins only (ACADEMY_OWNER / entered Super Admin) — checked in the controller.
    Route::get('/academy/export', [AcademyExportController::class, 'index']);
    Route::get('/academy/export/{dataset}', [AcademyExportController::class, 'show'])->where('dataset', '[a-z_]+');

    // Settings → Admins: the academy's full-access logins. Admins only, checked in the controller;
    // never yourself off, never the last active admin off.
    Route::get('/academy/admins', [AcademyAdminController::class, 'index']);
    Route::post('/academy/admins', [AcademyAdminController::class, 'store']);
    Route::patch('/academy/admins/{id}', [AcademyAdminController::class, 'update'])->whereUuid('id');

    // Settings → WhatsApp — the academy pairs its own number by QR (no Super Admin link needed).
    // settings.manage like the Controls tab; only for clients holding the WhatsApp module.
    Route::middleware('entitled:whatsapp.automation')->group(function () {
        Route::get('/academy/whatsapp', [AcademyWhatsAppController::class, 'show']);
        Route::get('/academy/whatsapp/health', [AcademyWhatsAppController::class, 'health']);
        Route::post('/academy/whatsapp/connect', [AcademyWhatsAppController::class, 'connect']);
        Route::post('/academy/whatsapp/logout', [AcademyWhatsAppController::class, 'logout']);
    });

    // The academy's WhatsApp page: lesson reminders into WhatsApp groups (a student's, a teacher's, a
    // class's) and/or private messages, ahead of a lesson and when it starts, sent once the academy
    // launches them. Switched on per client by a Super Admin (opt-in); gates inside.
    Route::middleware('entitled:whatsapp.group_reminders')->group(function () {
        Route::get('/lesson-reminders', [LessonReminderController::class, 'show']);
        Route::put('/lesson-reminders/settings', [LessonReminderController::class, 'updateSettings']);
        Route::post('/lesson-reminders/launch', [LessonReminderController::class, 'launch']);
        Route::post('/lesson-reminders/stop', [LessonReminderController::class, 'stop']);
        Route::get('/lesson-reminders/groups', [LessonReminderController::class, 'groups']);
        Route::post('/lesson-reminders/groups/{groupId}/test', [LessonReminderController::class, 'test'])
            ->whereUuid('groupId')->middleware('throttle:10,1');
        Route::get('/lesson-reminders/assignments', [LessonReminderController::class, 'assignments']);
        Route::get('/lesson-reminders/assignments/{kind}/{id}', [LessonReminderController::class, 'person'])
            ->whereIn('kind', ['student', 'teacher', 'class'])->whereUuid('id');
        Route::put('/lesson-reminders/assignments/{kind}/{id}', [LessonReminderController::class, 'assign'])
            ->whereIn('kind', ['student', 'teacher', 'class'])->whereUuid('id');
        Route::get('/lesson-reminders/log', [LessonReminderController::class, 'log']);
    });

    // المساعد الذكي: ask about the academy's own data in plain words; Claude answers from the panel's
    // own read endpoints, as the person asking. Opt-in per client; `assistant.use` inside. Each
    // question calls a paid API, so asking is throttled per person on top of the academy's cap.
    Route::middleware('entitled:ai.assistant')->group(function () {
        Route::get('/assistant', [AssistantController::class, 'show']);
        Route::get('/assistant/conversations/{id}', [AssistantController::class, 'conversation'])->whereUuid('id');
        Route::post('/assistant/ask', [AssistantController::class, 'ask'])->middleware('throttle:20,1');
    });

    // WhatsApp page → مساعد واتساب: one group made from the panel that gets the day's summary at
    // the academy's hours and answers typed requests. Opt-in per client; settings.manage inside.
    Route::middleware('entitled:whatsapp.assistant')->group(function () {
        Route::get('/whatsapp-assistant', [WhatsAppAssistantController::class, 'show']);
        Route::put('/whatsapp-assistant', [WhatsAppAssistantController::class, 'update']);
        Route::delete('/whatsapp-assistant', [WhatsAppAssistantController::class, 'destroy']);
        Route::post('/whatsapp-assistant/group', [WhatsAppAssistantController::class, 'createGroup'])->middleware('throttle:5,1');
        Route::post('/whatsapp-assistant/number', [WhatsAppAssistantController::class, 'linkNumber'])->middleware('throttle:5,1');
        Route::post('/whatsapp-assistant/send-now', [WhatsAppAssistantController::class, 'sendNow'])->middleware('throttle:6,1');
    });

    // WhatsApp page → الأقسام والأرقام: sales, supervision and payments with numbers of their own
    // (extra sending numbers, read-only numbers) and a destination for every reminder. Opt-in per
    // client; the owner's and the Super Admin's screen (checked inside).
    Route::middleware('entitled:whatsapp.desks')->group(function () {
        Route::get('/whatsapp-desks', [WhatsAppDeskController::class, 'index']);
        Route::get('/whatsapp-desks/groups', [WhatsAppDeskController::class, 'groups']);
        // The page around them: every desk's jobs, what went out, the daily report.
        Route::get('/whatsapp-desks/hub', [WhatsAppHubController::class, 'show']);
        Route::get('/whatsapp-desks/load', [WhatsAppHubController::class, 'load']);
        Route::put('/whatsapp-desks/daily', [WhatsAppHubController::class, 'updateDaily']);
        Route::put('/whatsapp-desks/{desk}/jobs/{job}', [WhatsAppHubController::class, 'updateJob'])->whereIn('desk', ['SALES', 'SUPERVISION', 'PAYMENTS'])->whereAlpha('job');
        Route::get('/whatsapp-desks/chats/{id}', [WhatsAppHubController::class, 'chat'])->whereUuid('id');
        Route::post('/whatsapp-desks/chats/{id}/settle', [WhatsAppHubController::class, 'settleChat'])->whereUuid('id');
        Route::post('/whatsapp-desks/chats/{id}/reopen', [WhatsAppHubController::class, 'reopenChat'])->whereUuid('id');
        Route::post('/whatsapp-desks/claims/{id}/reopen', [WhatsAppHubController::class, 'reopenClaim'])->whereUuid('id');
        Route::post('/whatsapp-desks/numbers', [WhatsAppDeskController::class, 'storeNumber']);
        Route::patch('/whatsapp-desks/numbers/{kind}/{id}', [WhatsAppDeskController::class, 'updateNumber'])->whereUuid('id');
        Route::delete('/whatsapp-desks/numbers/{kind}/{id}', [WhatsAppDeskController::class, 'destroyNumber'])->whereUuid('id');
        Route::post('/whatsapp-desks/numbers/{kind}/{id}/connect', [WhatsAppDeskController::class, 'connect'])->whereUuid('id')->middleware('throttle:12,1');
        Route::get('/whatsapp-desks/numbers/{kind}/{id}/status', [WhatsAppDeskController::class, 'status'])->whereUuid('id');
        Route::put('/whatsapp-desks/reading', [WhatsAppDeskController::class, 'updateReading']);
        Route::post('/whatsapp-desks/agent/run', [WhatsAppDeskController::class, 'runAgent'])->middleware('throttle:6,1');
        Route::post('/whatsapp-desks/{desk}/agent/run', [WhatsAppDeskController::class, 'runAgent'])->whereIn('desk', ['SALES', 'SUPERVISION', 'PAYMENTS'])->middleware('throttle:6,1');
        Route::post('/whatsapp-desks/agent/proposals/{id}/decide', [WhatsAppDeskController::class, 'decideProposal'])->whereUuid('id');
        Route::post('/whatsapp-desks/agent/actions/{id}/undo', [WhatsAppDeskController::class, 'undoAction'])->whereUuid('id');
        Route::get('/whatsapp-desks/watch', [WhatsAppDeskController::class, 'watch']);
        Route::put('/whatsapp-desks/owner-features', [WhatsAppDeskController::class, 'ownerFeature']);
        Route::get('/whatsapp-desks/auto-followups', [WhatsAppDeskController::class, 'autoFollowUps']);
        Route::put('/whatsapp-desks/auto-followups', [WhatsAppDeskController::class, 'updateAutoFollowUps']);
        Route::post('/whatsapp-desks/findings/{id}/decide', [WhatsAppDeskController::class, 'decideFinding'])->whereUuid('id');
        Route::post('/whatsapp-desks/{desk}/watch/run', [WhatsAppDeskController::class, 'runWatch'])->whereIn('desk', ['SALES', 'SUPERVISION', 'PAYMENTS'])->middleware('throttle:6,1');
        Route::get('/whatsapp-desks/claims/{id}/proof', [WhatsAppDeskController::class, 'claimProof'])->whereUuid('id');
        Route::post('/whatsapp-desks/claims/{id}/record', [WhatsAppDeskController::class, 'recordClaim'])->whereUuid('id');
        Route::post('/whatsapp-desks/claims/{id}/dismiss', [WhatsAppDeskController::class, 'dismissClaim'])->whereUuid('id');
        Route::get('/whatsapp-desks/trials', [WhatsAppDeskController::class, 'trials']);
        Route::put('/whatsapp-desks/trials/{id}/group', [WhatsAppDeskController::class, 'trialGroup'])->whereUuid('id');
        Route::patch('/whatsapp-desks/targets/{id}', [WhatsAppDeskController::class, 'updateTarget'])->whereUuid('id');
        Route::delete('/whatsapp-desks/targets/{id}', [WhatsAppDeskController::class, 'destroyTarget'])->whereUuid('id');
        Route::post('/whatsapp-desks/targets/{id}/test', [WhatsAppDeskController::class, 'testTarget'])->whereUuid('id')->middleware('throttle:10,1');
        Route::put('/whatsapp-desks/{desk}', [WhatsAppDeskController::class, 'updateDesk'])->whereIn('desk', ['SALES', 'SUPERVISION', 'PAYMENTS']);
        Route::post('/whatsapp-desks/{desk}/targets', [WhatsAppDeskController::class, 'storeTarget'])->whereIn('desk', ['SALES', 'SUPERVISION', 'PAYMENTS']);
    });

    // Per-academy teacher specializations (Settings). Read for the teacher-form dropdown;
    // create/edit/delete require specialization.manage.
    Route::get('/specializations', [SpecializationController::class, 'index']);
    Route::post('/specializations', [SpecializationController::class, 'store']);
    Route::patch('/specializations/{id}', [SpecializationController::class, 'update']);
    Route::delete('/specializations/{id}', [SpecializationController::class, 'destroy']);

    // Per-academy payment channel settings (Settings → Payment). Read requires invoice.read;
    // writes require payment_settings.manage. Three fixed channels: BANK_TRANSFER, PAYPAL, XPAY.
    Route::get('/payment-settings', [PaymentSettingsController::class, 'index']);
    Route::put('/payment-settings/{method}', [PaymentSettingsController::class, 'upsert']);

    // Per-academy certificate templates (Certificates). Plan-gated (entitled:certificates);
    // certificate.read / certificate.manage guard individual operations.
    Route::middleware('entitled:certificates')->group(function () {
        Route::get('/certificate-templates', [CertificateTemplateController::class, 'index']);
        Route::put('/certificate-templates/{number}', [CertificateTemplateController::class, 'update']);
    });

    // The academy's REPORT CARD wording — the voice behind the shareable session/trial report
    // image (the design lives in the web client). NOT plan-gated: every academy that can write a
    // session report can send its guardian a branded card. `session.read` guards the preview,
    // `report_field.manage` the edit (see ReportCardTemplateController).
    // Switchable per client (entitled:report_card): without it there is no card to draw.
    Route::middleware('entitled:report_card')->group(function () {
        Route::get('/report-card-template', [ReportCardTemplateController::class, 'show']);
        Route::put('/report-card-template', [ReportCardTemplateController::class, 'update']);
    });

    // The academy's own lesson report: its form (the report fields) and the WhatsApp message those
    // values are poured into. Switched on per client (entitled:lesson_report, opt-in); without it
    // the report stays the free-text box. report_field.manage throughout (LessonReportController).
    Route::middleware('entitled:lesson_report')->group(function () {
        Route::get('/lesson-report', [LessonReportController::class, 'show']);
        Route::put('/lesson-report/message', [LessonReportController::class, 'updateMessage']);
        Route::post('/lesson-report/preview', [LessonReportController::class, 'preview']);
        Route::post('/lesson-report/presets/{preset}', [LessonReportController::class, 'applyPreset']);
    });

    // Scheduling & sessions (Sprint 5 §8). The weekly schedule is the rule; sessions are the
    // materialised occurrences. Every route is capability-gated and tenant-scoped by RLS;
    // generation is idempotent and audited (generator.run with created/removed counts).
    Route::get('/timetables', [ScheduleController::class, 'index']);
    Route::get('/students/{id}/schedule', [ScheduleController::class, 'show']);
    Route::put('/students/{id}/schedule', [ScheduleController::class, 'put']);
    Route::delete('/students/{id}/schedule', [ScheduleController::class, 'destroy']);

    // Clocks: the academy's, the ones its students live on, and what a change of time in any
    // country does to the lessons. `anchor` ties timetables to a student's own clock in bulk.
    Route::get('/clock/zones', [ClockController::class, 'zones']);
    Route::get('/clock/changes', [ClockController::class, 'changes']);
    Route::post('/clock/anchor', [ClockController::class, 'anchor']);

    Route::post('/sessions', [SessionController::class, 'store']);
    Route::post('/sessions/{id}/reschedule', [SessionController::class, 'reschedule']);
    // Excused, the new time agreed later: the lesson stops now (no reminder, no alert), the time
    // is picked from the "waiting for a time" list — or the lesson goes back where it was.
    Route::post('/sessions/{id}/postpone', [SessionPostponeController::class, 'postpone'])->whereUuid('id');
    Route::post('/sessions/{id}/pick-time', [SessionPostponeController::class, 'pickTime'])->whereUuid('id');
    Route::post('/sessions/{id}/postpone/undo', [SessionPostponeController::class, 'undo'])->whereUuid('id');
    // Another teacher covers this one private lesson (backup / leave cover), paid at that kind's rate.
    Route::post('/sessions/{id}/substitute', [SessionSubstituteController::class, 'set'])->whereUuid('id');
    Route::post('/sessions/{id}/cancel', [SessionController::class, 'cancel']);
    // Take a lesson off the books (session.delete): money reversed, the row kept hidden.
    Route::post('/sessions/bulk-delete', [SessionController::class, 'bulkDestroy']);
    Route::delete('/sessions/{id}', [SessionController::class, 'destroy']);

    Route::get('/calendar', [CalendarController::class, 'index']);

    // Free Trials (Free-Trials module) — the trials board: every trial the academy has run, the
    // day's agenda, the ones still waiting on a decision, and the statistics over them. A CRM lead
    // books its trial from the CRM (POST /crm/leads/{id}/trial); POST /trials is the trials page's
    // own "add a trial" for a walk-in prospect or an existing student. Owner-only: `trial.read`
    // (list/agenda/stats) and `trial.manage` (book/update/cancel/convert). Plan-gated
    // (entitled:trials — a FREE-trial & PRO feature, not BASIC). The literal `summary`, `agenda`
    // and `teachers` are GET-only segments, so they never collide with the `{id}` writes.
    Route::middleware('entitled:trials')->group(function () {
        Route::get('/trials', [TrialController::class, 'index']);
        Route::get('/trials/summary', [TrialController::class, 'summary']);
        Route::get('/trials/agenda', [TrialController::class, 'agenda']);
        Route::get('/trials/teachers', [TrialController::class, 'teachers']);
        Route::post('/trials', [TrialController::class, 'store']);
        Route::patch('/trials/{id}', [TrialController::class, 'update']);
        Route::post('/trials/{id}/convert', [TrialController::class, 'convert']);
        Route::delete('/trials/{id}', [TrialController::class, 'destroy']); // cancel — row stays as CANCELLED
        Route::delete('/trials/{id}/permanent', [TrialController::class, 'remove']); // delete — gone from the record
    });

    // The learning centre's home-screen numbers (App\Support\AcademyProfile, CENTRE): today's classes,
    // the week's attendance, running groups and the subscriptions about to run out. Behind the
    // centre switch — a Quran academy keeps its own dashboard and never calls this.
    Route::middleware('entitled:centre')->get('/dashboard/centre', [CentreDashboardController::class, 'show']);
    Route::middleware('entitled:centre')->get('/dashboard/centre/trend', [CentreDashboardController::class, 'trend']);
    // Rates for the home screen's money cards: an academy billing in several currencies reads one
    // total in its own currency. Behind no module, since every dashboard shows money; the controller
    // asks for a money reader (invoice.read or payout.read).
    Route::get('/dashboard/exchange-rates', [ExchangeRateController::class, 'dashboard']);

    // ── Levels / grades (docs/centre-profile, Phase 2.1) ─────────────────────────────────────
    // The academy's own ordered list of levels (Settings, specialization.manage to change), the
    // level a student stands at, and the promotion that moves them up with a history. A centre's,
    // and since 2026-11-10 any Quran academy that switched levels on in Settings (`levels.on`).
    Route::middleware('levels.on')->group(function () {
        Route::get('/levels', [LevelController::class, 'index']);
        Route::post('/levels', [LevelController::class, 'store']);
        Route::patch('/levels/{id}', [LevelController::class, 'update'])->whereUuid('id');
        Route::delete('/levels/{id}', [LevelController::class, 'destroy'])->whereUuid('id');
        Route::post('/students/{id}/promote', [StudentLevelController::class, 'promote'])->whereUuid('id');
        Route::get('/students/{id}/level-history', [StudentLevelController::class, 'history'])->whereUuid('id');
    });

    // ── Rooms (docs/centre-profile/02-COHERENCE-AUDIT §3) ────────────────────────────────────
    // The centre's own list of rooms (Settings, specialization.manage to change); a group points
    // at one and the timetable's clash check compares rooms by id. A centre's only.
    Route::middleware('entitled:centre')->group(function () {
        Route::get('/rooms', [RoomController::class, 'index']);
        Route::post('/rooms', [RoomController::class, 'store']);
        Route::patch('/rooms/{id}', [RoomController::class, 'update'])->whereUuid('id');
        Route::delete('/rooms/{id}', [RoomController::class, 'destroy'])->whereUuid('id');
    });

    // ── Group defaults (docs/centre-profile/02-COHERENCE-AUDIT §3) ──────────────────────────
    // What a centre's new group opens on (lesson length, billing, lessons a month, teacher pay,
    // online or in a room): the group form pre-fills from them on create. A centre's only.
    Route::middleware('entitled:centre')->group(function () {
        Route::get('/group-defaults', [GroupDefaultsController::class, 'show']);
        Route::patch('/group-defaults', [GroupDefaultsController::class, 'update']);
    });

    // Group classes (docs/groups) — one teacher, several students, a weekly timetable, its own
    // lessons and attendance sheet. A group lesson is NOT a `sessions` row; it lives in
    // class_group_lessons and reaches the calendar as its own feed. `group.read` opens the pages
    // (row-scoped for a TEACHER to their own groups), `group.manage` changes them; the sheet rides
    // session.mark_attendance / session.revert_attendance. Switchable per client (entitled:groups).
    Route::middleware('entitled:groups')->group(function () {
        // The section's cross-group pages (GroupBoardController): every lesson, every member, the
        // month's money, the reports — across all the caller's groups.
        Route::get('/group-lessons', [GroupBoardController::class, 'lessons']);
        Route::get('/group-lessons/summary', [GroupBoardController::class, 'lessonsSummary']);
        Route::get('/group-members', [GroupBoardController::class, 'members']);
        Route::get('/group-payments', [GroupBoardController::class, 'payments']);
        Route::get('/group-reports', [GroupBoardController::class, 'reports']);
        Route::get('/groups', [ClassGroupController::class, 'index']);
        Route::post('/groups', [ClassGroupController::class, 'store']);
        Route::get('/groups/{id}', [ClassGroupController::class, 'show'])->whereUuid(['id']);
        Route::patch('/groups/{id}', [ClassGroupController::class, 'update'])->whereUuid(['id']);
        Route::get('/groups/{id}/past-pay', [ClassGroupController::class, 'pastPayPreview'])->whereUuid(['id']);
        Route::delete('/groups/{id}', [ClassGroupController::class, 'destroy'])->whereUuid(['id']);
        Route::post('/groups/{id}/archive', [ClassGroupController::class, 'archive'])->whereUuid(['id']);
        Route::post('/groups/{id}/restore', [ClassGroupController::class, 'restore'])->whereUuid(['id']);
        Route::post('/groups/{id}/members', [ClassGroupController::class, 'addMembers'])->whereUuid(['id']);
        Route::delete('/groups/{id}/members/{studentId}', [ClassGroupController::class, 'removeMember'])->whereUuid(['id', 'studentId']);
        Route::get('/groups/{id}/members/{studentId}/leave-quote', [ClassGroupController::class, 'leaveQuote'])->whereUuid(['id', 'studentId']);
        Route::get('/groups/{id}/trial-price', [ClassGroupController::class, 'trialPrice'])->whereUuid('id');
        Route::post('/groups/{id}/trial', [ClassGroupController::class, 'bookTrial'])->whereUuid('id');
        Route::patch('/groups/{id}/members/{studentId}', [ClassGroupController::class, 'updateMember'])->whereUuid(['id', 'studentId']);
        Route::post('/groups/{id}/members/{studentId}/move', [ClassGroupController::class, 'moveMember'])->whereUuid(['id', 'studentId']);
        Route::post('/groups/{id}/members/{studentId}/undo', [ClassGroupController::class, 'undoMember'])->whereUuid(['id', 'studentId']);
        // The group's month in money (docs/groups §Money): charges, paid/outstanding, teacher cost.
        Route::get('/groups/{id}/money', [ClassGroupController::class, 'money'])->whereUuid(['id']);
        Route::get('/groups/{id}/lessons', [ClassGroupController::class, 'lessons'])->whereUuid(['id']);
        Route::post('/groups/{id}/lessons', [ClassGroupController::class, 'addLesson'])->whereUuid(['id']);
        Route::get('/group-lessons/{id}', [ClassGroupLessonController::class, 'show'])->whereUuid(['id']);
        Route::post('/group-lessons/{id}/attendance', [ClassGroupLessonController::class, 'attendance'])->whereUuid(['id']);
        Route::patch('/group-lessons/{id}/admin-note', [ClassGroupLessonController::class, 'adminNote'])->whereUuid(['id']);
        Route::post('/group-lessons/{id}/attendance/revert', [ClassGroupLessonController::class, 'revert'])->whereUuid(['id']);
        Route::post('/group-lessons/{id}/students/{studentId}/remove', [ClassGroupLessonController::class, 'removeStudent'])->whereUuid(['id', 'studentId']);
        Route::post('/group-lessons/{id}/cancel', [ClassGroupLessonController::class, 'cancel'])->whereUuid(['id']);
        Route::post('/group-lessons/{id}/reschedule', [ClassGroupLessonController::class, 'reschedule'])->whereUuid(['id']);
    });

    // ── Course term + waiting list (docs/centre-profile, Phase 2 §2) ──────────────────────────────
    // A centre's group is a course term: when it ends it is renewed, its students promoted, or it is
    // closed (CourseTerm) — and a full one keeps a waiting list at the door (GroupWaitlist). The
    // lifecycle and the list are group.manage; reading the list is group.read. Behind the centre AND
    // the groups switches: a Quran academy gets 402 and its group endpoints only gain nullable keys.
    Route::middleware(['entitled:centre', 'entitled:groups'])->group(function () {
        Route::post('/groups/{id}/renew', [CourseTermController::class, 'renew'])->whereUuid('id');
        Route::post('/groups/{id}/promote', [CourseTermController::class, 'promote'])->whereUuid('id');
        Route::post('/groups/{id}/close', [CourseTermController::class, 'close'])->whereUuid('id');
        Route::get('/groups/{id}/waitlist', [GroupWaitlistController::class, 'index'])->whereUuid('id');
        Route::post('/groups/{id}/waitlist', [GroupWaitlistController::class, 'store'])->whereUuid('id');
        Route::patch('/groups/{id}/waitlist/reorder', [GroupWaitlistController::class, 'reorder'])->whereUuid('id');
        Route::delete('/groups/{id}/waitlist/{entryId}', [GroupWaitlistController::class, 'destroy'])->whereUuid(['id', 'entryId']);
        Route::post('/groups/{id}/waitlist/{entryId}/seat', [GroupWaitlistController::class, 'seat'])->whereUuid(['id', 'entryId']);
    });
    // ── end course term + waiting list ──────────────────────────────────────────────────────────────

    // ── Course-only students (`course_students`, Ana Muslim 2026-11-21) ───────────────────────────
    // A course that is over turns its course-only students into former students (CourseGraduation).
    // Opt-in per client: every academy without the switch gets 402 here and nothing else changes.
    Route::middleware(['entitled:course_students', 'entitled:groups'])->group(function () {
        Route::get('/groups/{id}/former-students', [CourseStudentsController::class, 'preview'])->whereUuid('id');
        Route::post('/groups/{id}/former-students', [CourseStudentsController::class, 'apply'])->whereUuid('id');
    });

    // ── Centre assessments + term reports (docs/centre-profile, Phase 2 §5) ──────────────────────
    // A group's grade sheet (assessments × students) and the per-student term report composed from
    // attendance + grades + the teacher's comment, publishable to the parent's page. Reads ride
    // `group.read` (a TEACHER's own groups); writing columns, cells and comments is `group.manage` OR
    // the group's own teacher (MarksOwnGroup); publishing is `group.manage` alone. Centre + groups
    // only: a Quran academy gets 402 and holds no rows.
    Route::middleware(['entitled:centre', 'entitled:groups'])->group(function () {
        Route::get('/groups/{id}/assessments', [GroupAssessmentController::class, 'index'])->whereUuid('id');
        Route::post('/groups/{id}/assessments', [GroupAssessmentController::class, 'store'])->whereUuid('id');
        Route::patch('/groups/{id}/assessments/{aid}', [GroupAssessmentController::class, 'update'])->whereUuid(['id', 'aid']);
        Route::delete('/groups/{id}/assessments/{aid}', [GroupAssessmentController::class, 'destroy'])->whereUuid(['id', 'aid']);
        Route::put('/groups/{id}/assessments/{aid}/scores', [GroupAssessmentController::class, 'scores'])->whereUuid(['id', 'aid']);
        Route::get('/groups/{id}/grades', [GroupAssessmentController::class, 'sheet'])->whereUuid('id');
        Route::get('/groups/{id}/reports', [GroupTermReportController::class, 'index'])->whereUuid('id');
        Route::post('/groups/{id}/reports/publish-all', [GroupTermReportController::class, 'publishAll'])->whereUuid('id');
        Route::get('/groups/{id}/students/{studentId}/report', [GroupTermReportController::class, 'show'])->whereUuid(['id', 'studentId']);
        Route::put('/groups/{id}/students/{studentId}/report', [GroupTermReportController::class, 'update'])->whereUuid(['id', 'studentId']);
        Route::post('/groups/{id}/students/{studentId}/report/publish', [GroupTermReportController::class, 'publish'])->whereUuid(['id', 'studentId']);
        Route::post('/groups/{id}/students/{studentId}/report/unpublish', [GroupTermReportController::class, 'unpublish'])->whereUuid(['id', 'studentId']);
    });
    // ── end centre assessments ───────────────────────────────────────────────────────────────────

    // ── Centre holidays + substitute teacher (docs/centre-profile, Phase 2 §3) ─────────────────────
    // The days a learning centre is closed: generation skips them, declaring one cancels the pending
    // lessons inside it (reason HOLIDAY), deleting it brings them back. Reads for anyone signed in,
    // writes are the academy's settings (settings.manage). A colleague covering ONE group lesson
    // (group.manage) is a centre's and a groups' feature both — the payout line follows the lesson's
    // teacher. All behind `entitled:centre`; a Quran academy gets 402 and nothing of it runs.
    Route::middleware('entitled:centre')->group(function () {
        Route::get('/holidays', [HolidayController::class, 'index']);
        Route::get('/holidays/preview', [HolidayController::class, 'preview']);
        Route::post('/holidays', [HolidayController::class, 'store']);
        Route::delete('/holidays/{id}', [HolidayController::class, 'destroy'])->whereUuid('id');
        Route::middleware('entitled:groups')->post('/group-lessons/{id}/substitute', [SubstituteController::class, 'set'])->whereUuid('id');
    });

    // ── The break between two terms (`term_break`, opt-in — Lingo, 2026-12-12) ────────────────────
    // Two dates: the term's last day and the day work resumes. Between them no lesson is generated
    // and no new month is charged; a month the term's end cuts short is charged for its lessons
    // before that day only. Reads for anyone signed in (the notice), writes are settings.manage.
    Route::middleware('entitled:term_break')->group(function () {
        Route::get('/term-break', [TermBreakController::class, 'show']);
        Route::get('/term-break/preview', [TermBreakController::class, 'preview']);
        Route::put('/term-break', [TermBreakController::class, 'update']);
        Route::delete('/term-break', [TermBreakController::class, 'destroy']);
    });

    // ── Centre private subscriptions (docs/centre-profile/01-PRIVATE-SUBSCRIPTION-SPLIT.md) ──────
    // A block of N lessons sold for one subject, on the ordinary one-to-one lessons; its own money
    // object off the Quran package engine. package.read / package.manage (the same codes, renamed in
    // the catalogue copy). Literal segments (`summary`, `students`) before `{id}`. Centre-only: 402.
    Route::middleware('entitled:centre')->group(function () {
        Route::get('/subscriptions', [CentreSubscriptionController::class, 'index']);
        Route::get('/subscriptions/summary', [CentreSubscriptionController::class, 'summary']);
        Route::get('/subscriptions/students', [CentreSubscriptionController::class, 'students']);
        Route::post('/subscriptions', [CentreSubscriptionController::class, 'store']);
        Route::get('/subscriptions/{id}', [CentreSubscriptionController::class, 'show'])->whereUuid('id');
        Route::patch('/subscriptions/{id}', [CentreSubscriptionController::class, 'update'])->whereUuid('id');
        Route::get('/subscriptions/{id}/settlement', [CentreSubscriptionController::class, 'settlement'])->whereUuid('id');
        Route::post('/subscriptions/{id}/close', [CentreSubscriptionController::class, 'close'])->whereUuid('id');
        Route::post('/subscriptions/{id}/settle', [CentreSubscriptionController::class, 'settle'])->whereUuid('id');
        Route::post('/subscriptions/{id}/cancel', [CentreSubscriptionController::class, 'cancel'])->whereUuid('id');
        Route::post('/subscriptions/lessons/{sessionId}/move', [CentreSubscriptionController::class, 'moveLesson'])->whereUuid('sessionId');
        // The family's one payment page: the old door sits behind the package switch this replaces.
        Route::post('/subscriptions/family/{guardianId}/pay-link', [FamilyPayController::class, 'issue'])->whereUuid('guardianId');
        Route::post('/subscriptions/{id}/remind', [CentreSubscriptionController::class, 'remind'])->whereUuid('id');
    });

    // ── Centre enrolment (docs/centre-profile Phase 2 §6) ─────────────────────────────────────────
    // The public form's settings card and the inbox of what it collected, with the one-click handoff
    // to a placement lesson (a `trials` row through TrialBooking). `trial.read` reads, `trial.manage`
    // changes, `settings.manage` edits the form. Centre-only: a Quran academy gets a 402.
    Route::middleware('entitled:centre')->group(function () {
        Route::get('/enrolment/form', [EnrolmentFormController::class, 'show']);
        Route::patch('/enrolment/form', [EnrolmentFormController::class, 'update']);
        Route::post('/enrolment/form/rotate-token', [EnrolmentFormController::class, 'rotateToken']);
        Route::get('/enrolment/requests', [EnrolmentRequestController::class, 'index']);
        Route::get('/enrolment/requests/summary', [EnrolmentRequestController::class, 'summary']);
        Route::patch('/enrolment/requests/{id}', [EnrolmentRequestController::class, 'update'])->whereUuid('id');
        // Booking the placement lesson needs the trials board too — it is where the lesson is run.
        Route::post('/enrolment/requests/{id}/placement', [EnrolmentRequestController::class, 'placement'])
            ->middleware('entitled:trials')->whereUuid('id');
    });
    // ── end centre enrolment ──────────────────────────────────────────────────────────────────────

    // ── Centre parent portal: the absence alert (docs/centre-profile, Phase 2 §4) ──────────────
    // A centre's switch that WhatsApps a family the moment a group sheet marks their child absent
    // (GroupAbsenceAlert), and the wording it sends. The parent's page itself is `/p/{token}` above;
    // its group blocks come from GuardianPortalCentre, keyed on the academy's switches, no route.
    Route::middleware(['entitled:centre', 'entitled:groups'])->group(function () {
        Route::get('/group-absence-alert', [GroupAbsenceAlertController::class, 'show']);
        Route::put('/group-absence-alert', [GroupAbsenceAlertController::class, 'update']);
        Route::post('/group-absence-alert/preview', [GroupAbsenceAlertController::class, 'preview']);
    });

    // CRM / Leads (CRM module). Sales/support staff capture prospective students as leads and
    // walk them through one pipeline board (NEW → CONTACTED → INTERESTED → TRIAL → SUBSCRIBED,
    // + LOST), keeping a per-lead activity timeline. The last two stages write real records:
    // `/trial` books the taster lesson (which is what puts it on the calendar) and `/convert`
    // links the student the lead became (which is what puts them on the Students page). Owner-only
    // by default (`crm.read` / `crm.manage`), meant to be delegated via a custom "Sales" role.
    // Plan-gated by its own billable module (entitled:crm) — including the trial booking, so a
    // sales desk never needs the trials capability to sell with one. Literal segments (`board`,
    // `summary`, and the sibling `/crm/teachers`) are declared before `{id}` so they aren't
    // captured as an id.
    Route::middleware('entitled:crm')->group(function () {
        Route::get('/crm/workspace', [WorkController::class, 'settings']);
        Route::patch('/crm/workspace', [WorkController::class, 'configure']);
        Route::put('/crm/workspace/team', [WorkController::class, 'organise']);
        Route::get('/crm/workspace/groups', [WorkController::class, 'groups']);
        Route::get('/crm/workspace/commissions', [WorkController::class, 'commissions']);
        Route::delete('/crm/workspace/commissions/{id}', [WorkController::class, 'voidCommission'])->whereUuid('id');
        Route::post('/crm/workspace/reminders/send', [WorkController::class, 'remindNow'])->middleware('throttle:6,1');
        Route::post('/crm/leads/{id}/assign', [WorkController::class, 'assign'])->whereUuid('id');
        Route::post('/crm/leads/{id}/follow-up', [WorkController::class, 'followUp'])->whereUuid('id');
        Route::post('/crm/leads/{id}/contact', [WorkController::class, 'contact'])->whereUuid('id');
        Route::get('/crm/leads', [LeadController::class, 'index']);
        Route::get('/crm/leads/board', [LeadController::class, 'board']);
        Route::get('/crm/leads/summary', [LeadController::class, 'summary']);
        Route::get('/crm/teachers', [LeadController::class, 'teachers']);
        Route::post('/crm/leads', [LeadController::class, 'store']);
        Route::get('/crm/leads/{id}', [LeadController::class, 'show']);
        Route::patch('/crm/leads/{id}', [LeadController::class, 'update']);
        Route::post('/crm/leads/{id}/notes', [LeadController::class, 'addNote']);
        Route::post('/crm/leads/{id}/trial', [LeadController::class, 'bookTrial']);
        Route::post('/crm/leads/{id}/agent/{action}/undo', [LeadController::class, 'undoAgent'])->whereUuid('id')->whereUuid('action');
        Route::post('/crm/leads/{id}/convert', [LeadController::class, 'convert']);
        Route::delete('/crm/leads/{id}', [LeadController::class, 'destroy']);

        // خطوط المبيعات: the reps' own WhatsApp numbers, linked for reading only (opt-in
        // `crm_inbox`). Linking and the desk's choices are the managers'; a rep sees the lines of
        // her sections. Nothing here sends a message.
        Route::middleware('entitled:crm_inbox')->group(function () {
            Route::get('/crm/inbox', [InboxController::class, 'index']);
            Route::put('/crm/inbox/settings', [InboxController::class, 'configure']);
            Route::post('/crm/inbox/lines', [InboxController::class, 'store']);
            Route::patch('/crm/inbox/lines/{id}', [InboxController::class, 'update'])->whereUuid('id');
            Route::delete('/crm/inbox/lines/{id}', [InboxController::class, 'destroy'])->whereUuid('id');
            Route::post('/crm/inbox/lines/{id}/connect', [InboxController::class, 'connect'])->whereUuid('id')->middleware('throttle:12,1');
            Route::get('/crm/inbox/lines/{id}/status', [InboxController::class, 'status'])->whereUuid('id');
            Route::get('/crm/inbox/chats/{id}', [InboxController::class, 'show'])->whereUuid('id');
            Route::post('/crm/inbox/chats/{id}/settle', [InboxController::class, 'settle'])->whereUuid('id');
            Route::get('/crm/leads/{id}/chats', [InboxController::class, 'forLead'])->whereUuid('id');
        });
    });

    // LMS / Courses (LMS module, docs/lms). Staff build on-demand courses — sections of lessons
    // (YouTube / text / PDF / audio now; uploaded video + quizzes in later phases) — that learners
    // watch on the academy's public subdomain. Owner-only by default (`course.read` / `course.manage`),
    // delegated via a custom "Courses" role. Plan-gated by its own billable module (entitled:lms).
    // Literal segments (`summary`, `sections`, `lessons`, `publish`) precede `{id}` so they aren't
    // captured as an id.
    Route::middleware('entitled:lms')->group(function () {
        Route::get('/courses', [CourseController::class, 'index']);
        Route::get('/courses/summary', [CourseController::class, 'summary']);
        // The course platform's own dashboard — the LMS client's home screen (literal, so it must
        // precede/avoid `{id}`, which is whereUuid'd).
        Route::get('/courses/dashboard', [LmsDashboardController::class, 'show']);
        // The money half of the trainer's first screen (docs/lms/v1 V1-08): sales by day for 7 or 30
        // days, receipts awaiting review, what sold. Read-only, `course_order.read`. Literal segment.
        Route::get('/courses/overview', [LmsOverviewController::class, 'show']);
        // The client's public-site content (docs/lms/09) — the only per-client half of the shared
        // learner-site template. Literal, so it must precede the whereUuid'd `/courses/{id}`.
        Route::get('/courses/site', [LmsSiteProfileController::class, 'show']);
        Route::put('/courses/site', [LmsSiteProfileController::class, 'update']);

        // Devices per learner, and the learner's name over the video. The owner's, like the rest of
        // the settings.
        Route::get('/courses/watch-settings', [WatchSettingsController::class, 'show']);
        Route::put('/courses/watch-settings', [WatchSettingsController::class, 'update']);

        // What the certificates of the courses look like and who gets one: the site's choice, and a
        // course that differs from it. Not the management system's `/certificate-templates`.
        Route::get('/courses/certificate-settings', [CertificateSettingsController::class, 'show']);
        Route::put('/courses/certificate-settings', [CertificateSettingsController::class, 'update']);
        Route::put('/courses/certificate-settings/{course}', [CertificateSettingsController::class, 'updateCourse'])->whereUuid('course');

        // The certificates that were issued. `learner.read` sees them; giving one by hand, taking one
        // back and correcting its name are `course.manage`.
        Route::get('/courses/certificates', [CertificateRegisterController::class, 'index']);
        Route::get('/courses/certificates/print', [CertificateRegisterController::class, 'print']);
        Route::get('/courses/certificates/candidates', [CertificateRegisterController::class, 'candidates']);
        Route::post('/courses/certificates', [CertificateRegisterController::class, 'store']);
        Route::patch('/courses/certificates/{id}', [CertificateRegisterController::class, 'update'])->whereUuid('id');
        Route::post('/courses/certificates/{id}/revoke', [CertificateRegisterController::class, 'revoke'])->whereUuid('id');
        Route::post('/courses/certificates/{id}/restore', [CertificateRegisterController::class, 'restore'])->whereUuid('id');

        // The trainer's switch for order messages from their own WhatsApp number. Only for a client
        // holding the WhatsApp module; the number is paired on `/academy/whatsapp`.
        Route::middleware('entitled:whatsapp.automation')->group(function () {
            Route::get('/courses/whatsapp-messages', [CourseMessagesController::class, 'show']);
            Route::put('/courses/whatsapp-messages', [CourseMessagesController::class, 'update']);
        });

        // The sales desk (docs/lms/10 §4) — the order queue, the receipts awaiting a decision and
        // the money the catalogue made. `course_order.read` opens it; every decision that moves
        // money or access additionally needs `course_order.manage`. All literal `orders` /
        // `payment-*` segments, so they precede the whereUuid'd `/courses/{id}` below.
        Route::get('/courses/orders', [LmsOrderController::class, 'index']);
        Route::get('/courses/orders/summary', [LmsOrderController::class, 'summary']);
        Route::get('/courses/orders/{id}', [LmsOrderController::class, 'show'])->whereUuid('id');
        Route::get('/courses/orders/{id}/receipts/{receiptId}/file', [LmsOrderController::class, 'receiptFile'])
            ->whereUuid(['id', 'receiptId']);
        Route::post('/courses/orders/{id}/approve', [LmsOrderController::class, 'approve'])->whereUuid('id');
        Route::post('/courses/orders/{id}/reject', [LmsOrderController::class, 'reject'])->whereUuid('id');
        Route::post('/courses/orders/{id}/refund', [LmsOrderController::class, 'refund'])->whereUuid('id');
        Route::post('/courses/orders/{id}/cancel', [LmsOrderController::class, 'cancel'])->whereUuid('id');
        Route::post('/courses/orders/{id}/status', [LmsOrderController::class, 'setStatus'])->whereUuid('id');

        // Where the client's money lands. Changing an account number is its own capability
        // (`payment_method.manage`); the currency is the academy's, guarded by payment_settings.manage.
        Route::get('/courses/payment-methods', [LmsPaymentMethodController::class, 'index']);
        Route::put('/courses/payment-methods', [LmsPaymentMethodController::class, 'update']);
        Route::put('/courses/payment-currency', [LmsPaymentMethodController::class, 'setCurrency']);
        // Digital products (docs/lms/11) — the books/PDFs half of the catalogue. All literal
        // `products` segments, so they precede the whereUuid'd `/courses/{id}` below. Gated by the
        // course capabilities: this IS the client's catalogue, just a different shelf of it.
        Route::get('/courses/products', [LmsProductController::class, 'index']);
        Route::get('/courses/products/summary', [LmsProductController::class, 'summary']);
        Route::post('/courses/products', [LmsProductController::class, 'store']);
        Route::get('/courses/products/{id}', [LmsProductController::class, 'show'])->whereUuid('id');
        Route::patch('/courses/products/{id}', [LmsProductController::class, 'update'])->whereUuid('id');
        Route::post('/courses/products/{id}/publish', [LmsProductController::class, 'setStatus'])->whereUuid('id');
        Route::delete('/courses/products/{id}', [LmsProductController::class, 'destroy'])->whereUuid('id');
        Route::post('/courses/products/{product}/files', [LmsProductController::class, 'storeFile'])->whereUuid('product');
        Route::post('/courses/products/{product}/files/reorder', [LmsProductController::class, 'reorderFiles'])->whereUuid('product');
        Route::patch('/courses/products/{product}/files/{id}', [LmsProductController::class, 'updateFile'])->whereUuid(['product', 'id']);
        Route::delete('/courses/products/{product}/files/{id}', [LmsProductController::class, 'destroyFile'])->whereUuid(['product', 'id']);
        // The course site's blog (docs/lms/12). Literal `posts` segments, so they precede the
        // whereUuid'd `/courses/{id}` below. Same capabilities as the catalogue it markets.
        Route::get('/courses/posts', [LmsBlogPostController::class, 'index']);
        Route::get('/courses/posts/summary', [LmsBlogPostController::class, 'summary']);
        Route::post('/courses/posts', [LmsBlogPostController::class, 'store']);
        Route::get('/courses/posts/{id}', [LmsBlogPostController::class, 'show'])->whereUuid('id');
        Route::patch('/courses/posts/{id}', [LmsBlogPostController::class, 'update'])->whereUuid('id');
        Route::post('/courses/posts/{id}/publish', [LmsBlogPostController::class, 'setStatus'])->whereUuid('id');
        Route::delete('/courses/posts/{id}', [LmsBlogPostController::class, 'destroy'])->whereUuid('id');
        // Booking requests (docs/lms/13) — the inbox every course-site booking form feeds, and the
        // forms themselves. Their own capability pair (booking.read / booking.manage): the person
        // answering "call me back" is not necessarily the one building courses. Literal segments,
        // so they precede the whereUuid'd `/courses/{id}` below.
        Route::get('/courses/bookings', [LmsBookingRequestController::class, 'index']);
        Route::get('/courses/bookings/summary', [LmsBookingRequestController::class, 'summary']);
        Route::get('/courses/bookings/{id}', [LmsBookingRequestController::class, 'show'])->whereUuid('id');
        Route::patch('/courses/bookings/{id}', [LmsBookingRequestController::class, 'update'])->whereUuid('id');
        Route::delete('/courses/bookings/{id}', [LmsBookingRequestController::class, 'destroy'])->whereUuid('id');
        Route::get('/courses/booking-forms', [LmsBookingFormController::class, 'index']);
        Route::post('/courses/booking-forms', [LmsBookingFormController::class, 'store']);
        Route::patch('/courses/booking-forms/{id}', [LmsBookingFormController::class, 'update'])->whereUuid('id');
        Route::delete('/courses/booking-forms/{id}', [LmsBookingFormController::class, 'destroy'])->whereUuid('id');

        Route::post('/courses', [CourseController::class, 'store']);
        Route::get('/courses/{id}', [CourseController::class, 'show'])->whereUuid('id');
        Route::patch('/courses/{id}', [CourseController::class, 'update'])->whereUuid('id');
        Route::post('/courses/{id}/publish', [CourseController::class, 'setStatus'])->whereUuid('id');
        Route::delete('/courses/{id}', [CourseController::class, 'destroy'])->whereUuid('id');

        Route::post('/courses/{course}/sections', [SectionController::class, 'store']);
        Route::post('/courses/{course}/sections/reorder', [SectionController::class, 'reorder']);
        Route::patch('/courses/{course}/sections/{id}', [SectionController::class, 'update']);
        Route::delete('/courses/{course}/sections/{id}', [SectionController::class, 'destroy']);

        Route::post('/courses/{course}/lessons', [LessonController::class, 'store']);
        Route::post('/courses/{course}/lessons/reorder', [LessonController::class, 'reorder']);
        Route::patch('/courses/{course}/lessons/{id}', [LessonController::class, 'update']);
        // Optional questions under any lesson (a QUIZ lesson's quiz is minted on create instead).
        Route::post('/courses/{course}/lessons/{id}/questions', [LessonController::class, 'questions']);
        Route::delete('/courses/{course}/lessons/{id}', [LessonController::class, 'destroy']);

        // Uploaded lesson media (VOD, docs/lms/04): reserve → PUT the file (presigned/​signed) →
        // confirm READY → poll status. `media` is a literal segment; `/courses/{id}` is whereUuid'd
        // above so it isn't captured as an id.
        Route::post('/courses/media/upload-url', [MediaController::class, 'createUpload']);
        Route::get('/courses/media/{id}', [MediaController::class, 'show'])->whereUuid('id');
        Route::post('/courses/media/{id}/uploaded', [MediaController::class, 'markUploaded'])->whereUuid('id');
        Route::post('/courses/media/{id}/retry', [MediaController::class, 'retry'])->whereUuid('id');

        // Quizzes (phase 4, docs/lms/04): the builder for a course; a QUIZ lesson references quizzes.id.
        // Correct-answer flags are returned to staff here but never to learners.
        // The cross-course listing + its results are literal (`quizzes` in the {course} slot), so they
        // precede the course-scoped routes below.
        Route::get('/courses/quizzes', [QuizController::class, 'index']);
        // What waits for the trainer's marks, the marks, and the files learners handed in.
        Route::get('/courses/quizzes/waiting', [QuizAttemptController::class, 'waiting']);
        Route::put('/courses/quizzes/attempts/{id}/marks', [QuizAttemptController::class, 'mark'])->whereUuid('id');
        Route::get('/courses/quizzes/files/{id}', [QuizAttemptController::class, 'file'])->whereUuid('id');
        Route::get('/courses/quizzes/{id}/results', [QuizController::class, 'results'])->whereUuid('id');
        // One learner's paper, and what the trainer may do about it.
        Route::get('/courses/quizzes/{id}/attempts', [QuizAttemptController::class, 'index'])->whereUuid('id');
        Route::get('/courses/quizzes/attempts/{id}', [QuizAttemptController::class, 'show'])->whereUuid('id');
        Route::delete('/courses/quizzes/attempts/{id}', [QuizAttemptController::class, 'destroy'])->whereUuid('id');
        Route::post('/courses/quizzes/{id}/learners/{learner}/extra-attempt', [QuizAttemptController::class, 'extra'])
            ->whereUuid(['id', 'learner']);
        // The question bank, questions read from a file, and a quiz copied to another course or into the bank.
        Route::get('/courses/quizzes/bank', [QuizBankController::class, 'index']);
        Route::post('/courses/quizzes/bank', [QuizBankController::class, 'store']);
        Route::put('/courses/quizzes/bank/categories/{id}', [QuizBankController::class, 'renameCategory'])->whereUuid('id');
        Route::put('/courses/quizzes/bank/{id}', [QuizBankController::class, 'update'])->whereUuid('id');
        Route::delete('/courses/quizzes/bank/{id}', [QuizBankController::class, 'destroy'])->whereUuid('id');
        Route::post('/courses/quizzes/import/preview', [QuizBankController::class, 'preview']);
        Route::post('/courses/quizzes/{id}/copy', [QuizBankController::class, 'copy'])->whereUuid('id');
        Route::post('/courses/quizzes/{id}/to-bank', [QuizBankController::class, 'toBank'])->whereUuid('id');
        Route::post('/courses/{course}/quizzes', [QuizController::class, 'store']);
        Route::get('/courses/{course}/quizzes/{id}', [QuizController::class, 'show']);
        Route::put('/courses/{course}/quizzes/{id}', [QuizController::class, 'update']);
        Route::delete('/courses/{course}/quizzes/{id}', [QuizController::class, 'destroy']);

        // Access codes (staff generate/hand out; learners redeem on the public site).
        Route::get('/courses/codes', [CodeController::class, 'index']);
        Route::post('/courses/codes/batch', [CodeController::class, 'batch']);
        Route::patch('/courses/codes/{id}', [CodeController::class, 'update']);
        Route::delete('/courses/codes/{id}', [CodeController::class, 'destroy']);

        // Coupons: a discount a learner types at checkout (docs/lms/v1 V1-10).
        Route::get('/courses/coupons', [CouponController::class, 'index']);
        Route::post('/courses/coupons', [CouponController::class, 'store']);
        Route::patch('/courses/coupons/{id}', [CouponController::class, 'update'])->whereUuid('id');
        Route::delete('/courses/coupons/{id}', [CouponController::class, 'destroy'])->whereUuid('id');

        // Learners + their enrollments (staff view; block / revoke access).
        Route::get('/courses/learners', [LearnerAdminController::class, 'index']);
        // Students the trainer brings in: one by hand, or a list from Excel / CSV (docs/lms/v1 V1-10).
        Route::post('/courses/learners', [LearnerIntakeController::class, 'store']);
        Route::post('/courses/learners/import/preview', [LearnerIntakeController::class, 'preview']);
        Route::post('/courses/learners/import', [LearnerIntakeController::class, 'import']);
        Route::post('/courses/learners/{id}/invite', [LearnerIntakeController::class, 'invite'])->whereUuid('id');
        Route::get('/courses/learners/{id}', [LearnerAdminController::class, 'show']);
        Route::post('/courses/learners/{id}/status', [LearnerAdminController::class, 'setStatus']);
        Route::post('/courses/learners/{id}/devices/reset', [LearnerAdminController::class, 'resetDevices'])->whereUuid('id');
        Route::post('/courses/learners/{id}/enrollment', [LearnerAdminController::class, 'setEnrollment']);
        Route::post('/courses/learners/{id}/product', [LearnerAdminController::class, 'setProductAccess']);
    });

    Route::post('/admin/generate-sessions', GenerateSessionsController::class);

    // Attendance & custom reports (Sprint 6 §8). The attendance outcome fires the billing hook
    // (§5) and sets the billable status Sprint 5 left untouched; the report engine renders the
    // academy's report_field_definitions and stores values keyed by field key. Every route is
    // capability-gated, RLS-scoped, and (for Teachers) row-filtered to their own sessions (§3.6).
    Route::get('/sessions/pending-attendance', [SessionController::class, 'pendingAttendance']);
    // The overdue worklist (الحصص المعلقة): lessons that ended more than the grace window ago and
    // still have no outcome. Literal segment, so it precedes /{id}.
    Route::get('/sessions/overdue', [SessionController::class, 'overdue']);
    // Day view for the attendance page (date-range + filters); before /{id} so it isn't captured.
    Route::get('/sessions/day', [SessionController::class, 'day']);
    // Count of today's SCHEDULED sessions for the sidebar Attendance badge; before /{id}.
    Route::get('/sessions/day/count', [SessionController::class, 'dayCount']);
    Route::get('/sessions/awaiting-time', [SessionPostponeController::class, 'index']);
    Route::get('/sessions/{id}', [SessionController::class, 'show']);
    Route::get('/sessions/{id}/duration-preview', [SessionController::class, 'durationPreview']);
    Route::patch('/sessions/{id}/duration', [SessionController::class, 'updateDuration']);
    Route::post('/sessions/{id}/attendance', [AttendanceController::class, 'store']);
    // The office's own note on a lesson (never shown to the teacher or the family).
    Route::patch('/sessions/{id}/admin-note', [AttendanceController::class, 'adminNote'])->whereUuid('id');
    // Take back a recorded outcome (session.revert_attendance — owners/supervisors, never a
    // teacher). Puts the lesson back to SCHEDULED, reversing the invoice line and the payout with
    // it, which is what makes a mis-marked lesson reschedulable again.
    Route::post('/sessions/{id}/attendance/revert', [AttendanceController::class, 'revert']);
    // "Following": a supervisor records that they are on this lesson (session.follow). Silences the
    // WhatsApp not-marked reminder for it and feeds the Supervision statistics page.
    // Both are the Supervision feature — switchable per client (entitled:supervision), because a
    // small academy with one teacher has nobody to supervise.
    Route::middleware('entitled:supervision')->group(function () {
        Route::post('/sessions/{id}/follow', [SessionFollowUpController::class, 'store']);
        // Supervision statistics (supervision.stats): follow promptness + marking promptness per person.
        Route::get('/supervision/stats', [SupervisionStatsController::class, 'index']);
    });
    // "Enter": the lesson's own teacher opens their meeting link; the press is logged for the
    // punctuality statistics on the teacher's profile. Not part of Supervision — every academy
    // whose teachers teach online needs it.
    Route::post('/sessions/{id}/join', [SessionJoinController::class, 'store']);
    Route::put('/sessions/{id}/report', [SessionReportController::class, 'put']);
    Route::post('/sessions/{id}/report/whatsapp-sent', [SessionReportController::class, 'whatsappSent']);
    Route::get('/students/{id}/reports', [SessionReportController::class, 'archive']);
    // The reports log (سجل التقارير): every private lesson's report across the caller's students.
    Route::get('/session-reports', [SessionReportController::class, 'log']);

    // Notifications & teacher-cancellation approvals (owner-only Notifications page, two tabs). A
    // TEACHER raises a cancellation REQUEST (session.cancel_request); the OWNER approves/rejects
    // (session.cancel_approve) and reads the queue + report-overdue feed via notification.read.
    // Literal segments (`summary`, `read-all`) are declared before `{id}` so they aren't captured.
    Route::post('/sessions/{id}/cancellation-request', [CancellationRequestController::class, 'store']);
    // A teacher requests a lesson be marked FREE (session.free_request); the owner approves it from
    // the same "Classes" queue (session.free_approve), deciding the billing in the approval popup.
    Route::post('/sessions/{id}/free-request', [CancellationRequestController::class, 'storeFree']);
    Route::get('/cancellation-requests', [CancellationRequestController::class, 'index']);
    Route::post('/cancellation-requests/{id}/approve', [CancellationRequestController::class, 'approve']);
    Route::post('/cancellation-requests/{id}/reject', [CancellationRequestController::class, 'reject']);

    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::get('/notifications/summary', [NotificationController::class, 'summary']);
    Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);
    Route::post('/notifications/{id}/read', [NotificationController::class, 'markRead']);

    // Student progress reports: a TEACHER submits a monthly report about one of their students
    // (student_report.submit); the OWNER reviews it on the Notifications "Student Reports" tab
    // (student_report.review). Plan-gated (entitled:student_reports — PRO feature); literal
    // segments are declared before `{id}` so they aren't captured.
    Route::middleware('entitled:student_reports')->group(function () {
        Route::get('/student-reports/students', [StudentProgressReportController::class, 'students']);
        Route::get('/student-reports/review', [StudentProgressReportController::class, 'review']);
        Route::get('/student-reports', [StudentProgressReportController::class, 'index']);
        Route::post('/student-reports', [StudentProgressReportController::class, 'store']);
        Route::post('/student-reports/{id}/approve', [StudentProgressReportController::class, 'approve']);
        Route::post('/student-reports/{id}/reject', [StudentProgressReportController::class, 'reject']);
    });

    // Invoicing (Sprint 7 §8). `close` is declared before `{id}` to prevent Laravel treating
    // the literal string "close" as an invoice ID. Plan-gated (entitled:invoicing),
    // capability-gated (invoice.read / invoice.create / etc.), and RLS-scoped.
    Route::middleware('entitled:invoicing')->group(function () {
        Route::get('/invoices', [InvoiceController::class, 'index']);
        Route::get('/invoices/summary', [InvoiceController::class, 'summary']);
        Route::get('/invoices/currency-breakdown', [InvoiceController::class, 'currencyBreakdown']);
        Route::get('/invoices/follow-up', [InvoiceController::class, 'followUp']);
        Route::get('/invoices/advance-quote', [InvoiceController::class, 'advanceQuote']);
        Route::post('/invoices', [InvoiceController::class, 'store']);
        Route::post('/invoices/advance', [InvoiceController::class, 'storeAdvance']);
        Route::post('/invoices/quick', [InvoiceController::class, 'storeQuick']);
        Route::post('/invoices/close', [InvoiceController::class, 'close']);
        Route::get('/invoices/{id}', [InvoiceController::class, 'show']);
        Route::delete('/invoices/{id}', [InvoiceController::class, 'destroy']);
        Route::patch('/invoices/{id}/due-on', [InvoiceController::class, 'setDueOn'])->whereUuid('id');
        Route::post('/invoices/{id}/mark-paid', [InvoiceController::class, 'markPaid']);
        Route::post('/invoices/{id}/undo-payment', [InvoiceController::class, 'undoPayment'])->whereUuid('id');
        Route::get('/invoices/{id}/payment-proof', [InvoiceController::class, 'paymentProof']);
        Route::post('/invoices/{id}/send-link', [InvoiceController::class, 'sendLink']);

        // Receipts (docs/groups/01-ACCOUNTING.md) — numbered money-in documents allocated to the
        // invoice lines they pay. Opt-in per client (entitled:accounting) on top of invoicing.
        Route::middleware('entitled:accounting')->group(function () {
            Route::get('/receipts', [ReceiptController::class, 'index']);
            Route::post('/receipts', [ReceiptController::class, 'store']);
            Route::get('/receipts/{id}', [ReceiptController::class, 'show'])->whereUuid('id');
            Route::post('/receipts/{id}/amend', [ReceiptController::class, 'amend'])->whereUuid('id');
            Route::post('/receipts/{id}/assign', [ReceiptController::class, 'assign'])->whereUuid('id');
            Route::post('/receipts/{id}/void', [ReceiptController::class, 'void'])->whereUuid('id');
            Route::post('/receipts/{id}/send', [ReceiptController::class, 'send'])->whereUuid('id');
            Route::get('/receipts/{id}/proof', [ReceiptController::class, 'proof'])->whereUuid('id');
            Route::post('/receipts/{id}/proof', [ReceiptController::class, 'attachProof'])->whereUuid('id');
            Route::get('/accounting/receipt-methods', [ReceiptController::class, 'methods']);
            Route::put('/accounting/receipt-methods', [ReceiptController::class, 'updateMethods']);
            Route::get('/payer-account', [ReceiptController::class, 'account']);
            Route::post('/two-month-offers', [ReceiptController::class, 'twoMonthOffer']);
            Route::get('/groups/{id}/accounts', [GroupAccountsController::class, 'show'])->whereUuid('id')->middleware('entitled:groups');
            // The Accounting section's pages.
            Route::get('/accounting/overview', [AccountingController::class, 'overview']);
            Route::get('/accounting/groups', [AccountingController::class, 'groups'])->middleware('entitled:groups');
            Route::get('/accounting/private', [AccountingController::class, 'privateLessons']);
            // One figure across currencies, for the income report. Not behind financial_statistics: a
            // client on the accounts may not hold that page.
            Route::get('/accounting/exchange-rates', [ExchangeRateController::class, 'all']);
            Route::get('/accounting/arrears', [AccountingController::class, 'arrears']);
            Route::post('/accounting/arrears/remind', [AccountingController::class, 'remind']);
            Route::get('/accounting/statement', [AccountingController::class, 'statement']);
            Route::get('/accounting/daily', [AccountingController::class, 'daily']);
            // The family card's money and follow-up notes.
            Route::get('/accounting/family/{guardianId}', [FamilyAccountController::class, 'show'])->whereUuid('guardianId');
            Route::post('/accounting/family/{guardianId}/notes', [FamilyAccountController::class, 'addNote'])->whereUuid('guardianId');
            Route::delete('/accounting/family/{guardianId}/notes/{noteId}', [FamilyAccountController::class, 'deleteNote'])->whereUuid(['guardianId', 'noteId']);
            Route::post('/accounting/family/{guardianId}/discounts', [FamilyAccountController::class, 'addDiscount'])->whereUuid('guardianId');
            Route::post('/accounting/family/{guardianId}/discounts/{discountId}/end', [FamilyAccountController::class, 'endDiscount'])->whereUuid(['guardianId', 'discountId']);
            Route::delete('/accounting/family/{guardianId}/discounts/{discountId}', [FamilyAccountController::class, 'cancelDiscount'])->whereUuid(['guardianId', 'discountId']);
            Route::patch('/accounting/family/{guardianId}/discounts/{discountId}', [FamilyAccountController::class, 'updateDiscount'])->whereUuid(['guardianId', 'discountId']);
            Route::post('/accounting/family/{guardianId}/opening-balance', [FamilyAccountController::class, 'openingBalance'])->whereUuid('guardianId');
            Route::post('/accounting/family/{guardianId}/charges', [FamilyAccountController::class, 'addCharge'])->whereUuid('guardianId');
            Route::post('/accounting/family/{guardianId}/discounts/{discountId}/apply-existing', [FamilyAccountController::class, 'applyDiscountToExisting'])->whereUuid(['guardianId', 'discountId']);
            Route::post('/accounting/family/{guardianId}/charges/{lineId}/cancel', [FamilyAccountController::class, 'cancelCharge'])->whereUuid(['guardianId', 'lineId']);
            Route::post('/accounting/family/{guardianId}/refund', [SettlementController::class, 'refund'])->whereUuid('guardianId');
            Route::patch('/accounting/family/{guardianId}/renewal-policy', [RenewalPolicyController::class, 'updateFamily'])->whereUuid('guardianId');
            Route::get('/accounting/discount-presets', [DiscountPresetController::class, 'index']);
            Route::post('/accounting/discount-presets', [DiscountPresetController::class, 'store']);
            Route::patch('/accounting/discount-presets/{id}', [DiscountPresetController::class, 'update'])->whereUuid('id');
            Route::get('/accounting/students/{studentId}/renewal-policy', [RenewalPolicyController::class, 'showStudent'])->whereUuid('studentId');
            Route::patch('/accounting/students/{studentId}/renewal-policy', [RenewalPolicyController::class, 'updateStudent'])->whereUuid('studentId');
            // The treasury and the money out.
            Route::get('/treasury', [TreasuryController::class, 'index']);
            Route::post('/treasury/accounts', [TreasuryController::class, 'storeAccount']);
            Route::patch('/treasury/accounts/{id}', [TreasuryController::class, 'updateAccount'])->whereUuid('id');
            Route::delete('/treasury/accounts/{id}', [TreasuryController::class, 'destroyAccount'])->whereUuid('id');
            Route::get('/treasury/accounts/{id}/ledger', [TreasuryController::class, 'ledger'])->whereUuid('id');
            Route::put('/treasury/methods', [TreasuryController::class, 'mapMethods']);
            Route::post('/treasury/transfers', [TreasuryController::class, 'storeTransfer']);
            Route::patch('/treasury/transfers/{id}', [TreasuryController::class, 'updateTransfer'])->whereUuid('id');
            Route::post('/treasury/transfers/{id}/void', [TreasuryController::class, 'voidTransfer'])->whereUuid('id');
            Route::post('/treasury/closings', [TreasuryController::class, 'close']);
            Route::delete('/treasury/closings/{id}', [TreasuryController::class, 'reopen'])->whereUuid('id');
            Route::post('/treasury/adjustments', [TreasuryController::class, 'storeAdjustment']);
            Route::post('/treasury/adjustments/{id}/void', [TreasuryController::class, 'voidAdjustment'])->whereUuid('id');
            Route::get('/expenses', [TreasuryController::class, 'expenses']);
            Route::post('/expenses', [TreasuryController::class, 'storeExpense']);
            Route::get('/expenses/salaries', [TreasuryController::class, 'salaries']);
            Route::patch('/expenses/{id}', [TreasuryController::class, 'updateExpense'])->whereUuid('id');
            Route::post('/expenses/{id}/void', [TreasuryController::class, 'voidExpense'])->whereUuid('id');
            Route::get('/expenses/{id}/attachment', [TreasuryController::class, 'attachment'])->whereUuid('id');
            Route::post('/expense-categories', [TreasuryController::class, 'storeCategory']);
            Route::patch('/expense-categories/{id}', [TreasuryController::class, 'updateCategory'])->whereUuid('id');
            Route::get('/accounting/income-expenses', [TreasuryController::class, 'incomeExpenses']);
            // صرف من الأرباح — the owner's month and her draws (`profit_draws`, owner only).
            Route::get('/accounting/profit', [ProfitController::class, 'show']);
            Route::post('/accounting/profit-draws', [ProfitController::class, 'store']);
            Route::patch('/accounting/profit-draws/{id}', [ProfitController::class, 'update'])->whereUuid('id');
            Route::post('/accounting/profit-draws/{id}/void', [ProfitController::class, 'void'])->whereUuid('id');
        });

        // Lesson packages (docs/lesson-packages) — the hour-based billing mode that replaces the
        // monthly invoice for the students on it. It IS invoicing on a different clock, so it
        // stays inside that gate — and carries its own switch (entitled:packages) on top, because
        // most academies bill monthly and never want the second clock offered to their staff.
        // Literal segments (`summary`, `students`) are declared before `{id}` so they are never
        // captured as a package ID.
        Route::middleware('entitled:packages')->group(function () {
            Route::get('/packages', [LessonPackageController::class, 'index']);
            Route::get('/packages/summary', [LessonPackageController::class, 'summary']);
            Route::get('/packages/students', [LessonPackageController::class, 'students']);
            // Bills paid before a student was on file, for "the first package is already paid".
            Route::get('/packages/paid-bills', [LessonPackageController::class, 'paidBills']);
            // One transfer for a family's packages, and the bill that may already hold the same money.
            Route::post('/packages/pay-together', [PackagePaymentController::class, 'payTogether']);
            Route::get('/packages/bill-twins', [PackagePaymentController::class, 'twins']);
            // The family's one payment link (`/f/{token}`), made the first time it is sent.
            Route::post('/packages/family/{guardianId}/pay-link', [FamilyPayController::class, 'issue']);
            Route::post('/packages/prepay', [LessonPackageController::class, 'prepay']);
            Route::get('/packages/lessons/{sessionId}/counting', [LessonPackageController::class, 'countingPreview'])->whereUuid('sessionId');
            Route::post('/packages/lessons/{sessionId}/counting', [LessonPackageController::class, 'setCounting'])->whereUuid('sessionId');
            Route::get('/packages/lessons/{sessionId}/delete', [LessonPackageController::class, 'lessonDeletePreview'])->whereUuid('sessionId');
            Route::delete('/packages/lessons/{sessionId}', [LessonPackageController::class, 'destroyLesson'])->whereUuid('sessionId');
            Route::get('/packages/lessons/{sessionId}/move', [LessonPackageController::class, 'lessonMovePreview'])->whereUuid('sessionId');
            Route::post('/packages/lessons/{sessionId}/move', [LessonPackageController::class, 'moveLesson'])->whereUuid('sessionId');
            Route::delete('/packages/prepayments/{id}', [LessonPackageController::class, 'cancelPrepayment'])->whereUuid('id');
            Route::post('/packages', [LessonPackageController::class, 'store']);
            Route::get('/packages/{id}', [LessonPackageController::class, 'show']);
            Route::patch('/packages/{id}', [LessonPackageController::class, 'update']);
            Route::post('/packages/{id}/top-up', [LessonPackageController::class, 'topUp'])->whereUuid('id');
            Route::post('/packages/{id}/sync-lessons', [LessonPackageController::class, 'syncLessons']);
            Route::post('/packages/{id}/close', [LessonPackageController::class, 'close']);
            Route::post('/packages/{id}/cancel', [LessonPackageController::class, 'cancel']);
            // What becomes of a prepaid block's unused money: the family's credit, paid back, or kept.
            Route::get('/packages/{id}/settlement', [SettlementController::class, 'show'])->whereUuid('id');
            Route::post('/packages/{id}/settle', [SettlementController::class, 'settle'])->whereUuid('id');
            Route::post('/packages/{id}/bill-overdraft', [LessonPackageController::class, 'billOverdraft']);
            Route::post('/packages/{id}/link-bill', [PackagePaymentController::class, 'linkBill'])->whereUuid('id');
            Route::post('/packages/{id}/bill-now', [LessonPackageController::class, 'billNow'])->whereUuid('id');
            Route::post('/packages/{id}/set-aside', [LessonPackageController::class, 'setAside'])->whereUuid('id');
            Route::post('/packages/{id}/remind', [LessonPackageController::class, 'remind']);

            // The ledger by hand: the owner adding, correcting and removing individual lessons on a
            // package. `lessons` here means the credit rows — the lessons that ate this block — and
            // adding one can CREATE the underlying attended session, so these are package.manage.
            Route::get('/packages/{id}/available-lessons', [LessonPackageController::class, 'availableLessons']);
            Route::get('/packages/{id}/lessons', [LessonPackageController::class, 'lessons'])->whereUuid('id');
            Route::post('/packages/{id}/lessons', [LessonPackageController::class, 'addLesson']);
            Route::patch('/packages/{id}/lessons/{creditId}', [LessonPackageController::class, 'updateLesson']);
            Route::delete('/packages/{id}/lessons/{creditId}', [LessonPackageController::class, 'removeLesson']);
        });
    });

    // Live FX rates (owner) — converts every academy currency into the home currency (EGP) so the
    // financial-statistics page can show one converted grand total and salaries in EGP. Switchable
    // per client with the page it feeds (entitled:financial_statistics); guarded by invoice.read
    // inside the controller (same gate as the statistics page).
    Route::middleware('entitled:financial_statistics')
        ->get('/reports/exchange-rates', [ExchangeRateController::class, 'index']);

    // المصاريف on that page: what the academy spends besides teachers and team (an ad campaign, a
    // tool, rent), typed by hand and taken off the month's profit. Read = finance.overview, write =
    // finance.expenses (both inside the controller).
    Route::middleware('entitled:financial_statistics')->group(function () {
        Route::get('/running-expenses', [RunningExpenseController::class, 'index']);
        Route::post('/running-expenses', [RunningExpenseController::class, 'store']);
        Route::patch('/running-expenses/{id}', [RunningExpenseController::class, 'update'])->whereUuid('id');
        Route::delete('/running-expenses/{id}', [RunningExpenseController::class, 'destroy'])->whereUuid('id');
    });

    // Payroll (Sprint 8 §8) — the second money document. Plan-gated (entitled:payroll).
    // `finalize` and `/me/payouts` are declared before `{id}` so the literal segments are
    // never treated as a payout ID. Owner endpoints require payout.read / payout.finalize;
    // the teacher self-view requires payout.read_own (§3.6). Profit summary is payout.read.
    Route::middleware('entitled:payroll')->group(function () {
        Route::get('/payouts', [PayoutController::class, 'index']);
        // Salaries for an arbitrary window rather than a calendar month. Declared before `{id}`
        // so the literal segment is never read as a payout ID.
        Route::get('/payouts/range', [PayoutController::class, 'range']);
        Route::get('/payouts/range/lessons', [PayoutController::class, 'rangeLessons']);
        // Corrections to the lessons behind a salary, sealed months included.
        Route::post('/payouts/lessons', [PayrollLessonController::class, 'store']);
        Route::post('/payouts/lessons/{id}/attend', [PayrollLessonController::class, 'attend']);
        Route::get('/payouts/lessons/{id}/removal-preview', [PayrollLessonController::class, 'removalPreview']);
        Route::delete('/payouts/lessons/{id}', [PayrollLessonController::class, 'destroy']);
        Route::get('/payouts/lessons/{id}/duration-preview', [PayrollLessonController::class, 'durationPreview']);
        Route::patch('/payouts/lessons/{id}/duration', [PayrollLessonController::class, 'updateDuration']);
        Route::post('/payouts/finalize', [PayoutController::class, 'finalize']);
        Route::get('/me/payouts', [PayoutController::class, 'mePayouts']);
        Route::get('/payouts/recalc-preview', [PayoutController::class, 'recalcPreview']);
        Route::get('/payouts/{id}', [PayoutController::class, 'show']);
        Route::delete('/payouts/{id}', [PayoutController::class, 'destroy'])->whereUuid('id');
        Route::patch('/payouts/{id}/transfer', [PayoutController::class, 'markTransfer'])->whereUuid('id');
        Route::post('/payouts/{id}/adjustments', [PayoutController::class, 'addAdjustment']);
        Route::delete('/payouts/{id}/adjustments/{adjustmentId}', [PayoutController::class, 'removeAdjustment']);
        Route::post('/payouts/{id}/reprice', [PayoutController::class, 'reprice']);
        Route::post('/payouts/{id}/carry-reprice', [PayoutController::class, 'carryReprice']);
        Route::get('/reports/profit-summary', [PayoutController::class, 'profitSummary']);
        // Substitutes on private lessons: the two hourly rates + weekly WhatsApp, and the week's statement.
        Route::get('/substitutes/settings', [SessionSubstituteController::class, 'settings']);
        Route::put('/substitutes/settings', [SessionSubstituteController::class, 'updateSettings']);
        Route::get('/substitutes/report', [SessionSubstituteController::class, 'report']);
        Route::post('/substitutes/paid', [SessionSubstituteController::class, 'markPaid']);
        Route::post('/substitutes/rate', [SessionSubstituteController::class, 'rate']);

        // Teacher quality + Discounts & Awards — payroll's two management surfaces, so they sit
        // under the SAME plan gate as the statements they move money on. RBAC splits by page:
        // the rubric/reports are teacher_quality.*, while an award/discount is a payout
        // adjustment and stays on payout.read / payout.adjust — nobody gains a way to move a
        // teacher's pay that they didn't already have. Literal segments (`summary`, `settings`,
        // `rubric`) are declared before `{id}` so they aren't captured as an id.
        // Switchable per client on top of payroll (entitled:teacher_quality): an academy can pay
        // teachers without grading them.
        Route::middleware('entitled:teacher_quality')->group(function () {
            Route::get('/quality/rubric', [QualityRubricController::class, 'index']);
            Route::post('/quality/rubric/categories', [QualityRubricController::class, 'storeCategory']);
            Route::patch('/quality/rubric/categories/{id}', [QualityRubricController::class, 'updateCategory']);
            Route::delete('/quality/rubric/categories/{id}', [QualityRubricController::class, 'destroyCategory']);
            Route::post('/quality/rubric/criteria', [QualityRubricController::class, 'storeCriterion']);
            Route::patch('/quality/rubric/criteria/{id}', [QualityRubricController::class, 'updateCriterion']);
            Route::delete('/quality/rubric/criteria/{id}', [QualityRubricController::class, 'destroyCriterion']);

            Route::get('/quality/reports/summary', [QualityReportController::class, 'summary']);
            Route::get('/quality/reports', [QualityReportController::class, 'index']);
            Route::post('/quality/reports', [QualityReportController::class, 'store']);
            Route::get('/quality/reports/{id}', [QualityReportController::class, 'show']);
            Route::delete('/quality/reports/{id}', [QualityReportController::class, 'destroy']);
            Route::get('/quality/teachers/{id}/sessions', [QualityReportController::class, 'teacherSessions']);

            Route::put('/quality/settings', [TeacherAdjustmentController::class, 'updateSettings']);

            // The teacher's own window onto everything above. Self-scoped in the controllers (RLS pins
            // the academy, not the person) — a pay document has to be readable by whoever it pays.
            Route::get('/me/quality-reports', [QualityReportController::class, 'mine']);
            Route::get('/me/quality-reports/{id}', [QualityReportController::class, 'mineShow']);
        });

        // Discounts & Awards: the deductions and rewards on a teacher's statements. A centre keeps
        // the page without the rubric, or the rows on it would have nowhere to be read or waived.
        Route::middleware('entitled:teacher_quality,centre')->group(function () {
            Route::get('/quality/settings', [TeacherAdjustmentController::class, 'settings']);
            Route::get('/quality/adjustments/summary', [TeacherAdjustmentController::class, 'summary']);
            Route::get('/quality/adjustments', [TeacherAdjustmentController::class, 'index']);
            Route::post('/quality/adjustments/{id}/waive', [TeacherAdjustmentController::class, 'waive']);
            Route::patch('/quality/adjustments/{id}', [TeacherAdjustmentController::class, 'update'])->whereUuid('id');
            Route::delete('/quality/adjustments/{id}', [TeacherAdjustmentController::class, 'destroy']);
            Route::post('/quality/teachers/{id}/adjustments', [TeacherAdjustmentController::class, 'store']);
            Route::get('/me/adjustments', [TeacherAdjustmentController::class, 'mine']);
        });
    });

    // Teacher performance — the monthly evaluation page (/teacher-quality): the supervisor's
    // lesson visits and conduct notes beside the reports and entry times the system already
    // records, weighed into one total per teacher per month. Same switch as the page it replaced
    // (entitled:teacher_quality), OUTSIDE the payroll gate: it reads lessons, never pay. Reading
    // takes teacher_quality.insights or .read, writing .manage, the weights settings.manage — all
    // checked in the controller. Literal segments are declared before `{id}`.
    Route::middleware('entitled:teacher_quality')->group(function () {
        Route::get('/me/teacher-performance', [TeacherPerformanceController::class, 'mine']);
        Route::get('/teacher-performance', [TeacherPerformanceController::class, 'index']);
        Route::get('/teacher-performance/settings', [TeacherPerformanceController::class, 'settings']);
        Route::put('/teacher-performance/settings', [TeacherPerformanceController::class, 'updateSettings']);
        Route::get('/teacher-performance/teachers/{id}', [TeacherPerformanceController::class, 'show']);
        Route::post('/teacher-performance/teachers/{id}/notes', [TeacherPerformanceController::class, 'storeNote']);
        Route::patch('/teacher-performance/notes/{id}', [TeacherPerformanceController::class, 'updateNote']);
        Route::delete('/teacher-performance/notes/{id}', [TeacherPerformanceController::class, 'destroyNote']);
        Route::post('/teacher-performance/teachers/{id}/visits', [TeacherPerformanceController::class, 'storeVisit']);
        Route::patch('/teacher-performance/visits/{id}', [TeacherPerformanceController::class, 'updateVisit']);
        Route::delete('/teacher-performance/visits/{id}', [TeacherPerformanceController::class, 'destroyVisit']);
    });

    // Video classroom (archive/video-platform/docs). Plan-gated by entitled:video.conferencing (402 on a
    // miss); each operation is capability-gated in the controller via Gate::authorize (403), and
    // every row is tenant-scoped by RLS. The academy owns the room (V-CTL-1): owners create/manage,
    // teachers join; recordings are on-demand (V-REC-1) and the token endpoint mints a scoped JWT.
    Route::middleware('entitled:video.conferencing')->group(function () {
        Route::get('/video/rooms', [VideoRoomController::class, 'index']);
        // Live occupancy across the academy's rooms (polled by the classroom panel). MUST precede the
        // `/video/rooms/{id}` routes below so "presence" isn't captured as a room id.
        Route::get('/video/rooms/presence', [VideoRoomController::class, 'presence']);
        Route::post('/video/rooms', [VideoRoomController::class, 'store']);
        Route::get('/video/recordings', [VideoRecordingController::class, 'index']);
        Route::get('/video/recordings/{id}/url', [VideoRecordingController::class, 'url']);
        Route::delete('/video/recordings/{id}', [VideoRecordingController::class, 'destroy']);
        Route::get('/video/rooms/{id}', [VideoRoomController::class, 'show']);
        Route::get('/video/rooms/{id}/logs', [VideoRoomController::class, 'logs']);
        Route::patch('/video/rooms/{id}', [VideoRoomController::class, 'update']);
        Route::delete('/video/rooms/{id}', [VideoRoomController::class, 'destroy']);
        Route::post('/video/rooms/{id}/token', [VideoRoomController::class, 'token']);
        Route::post('/video/rooms/{id}/rotate-link', [VideoRoomController::class, 'rotate']);
        Route::post('/video/rooms/{id}/recording', [VideoRecordingController::class, 'start']);
        Route::delete('/video/rooms/{id}/recording', [VideoRecordingController::class, 'stop']);
        // Host moderation (room.manage) — server-mediated SFU admin actions.
        Route::post('/video/rooms/{id}/participants/{identity}/mute', [VideoModerationController::class, 'mute']);
        Route::post('/video/rooms/{id}/participants/{identity}/mute-video', [VideoModerationController::class, 'muteVideo']);
        Route::post('/video/rooms/{id}/participants/{identity}/remove', [VideoModerationController::class, 'remove']);
        Route::post('/video/rooms/{id}/end', [VideoModerationController::class, 'end']);
    });
});
