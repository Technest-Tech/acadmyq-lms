<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Demo\TrialAcademies;
use App\Demo\WebTrials;
use App\Services\ModuleBilling;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\LmsSiteProfile;
use App\Support\Subdomain;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;
use Throwable;

/**
 * A trainer opens their own course platform from the public site (docs/lms/v1, V1-04).
 *
 * It comes through the same door as the school-management trial ({@see WebTrials}): the same form,
 * the same emailed code, the same throttles. What it makes is a different thing. That trial is a
 * sample academy built for a lead, at a `try-…` address, with a login we invent, and the office may
 * delete it ({@see TrialAcademies}). This is the trainer's own account from its first minute: an
 * empty LMS client at the address they chose, owned by the email they proved, with the password
 * they typed. No `sales_leads` row ever names it as a trial, so nothing that clears demo academies
 * can be pointed at it.
 *
 * The visitor chooses a name, an address and a password. Everything else is fixed here, the same
 * way the Super Admin's own "new course-platform client" form fixes it: the client type, its one
 * module on the course platform's trial length and trial caps (`lms.trial`), no price, and the owner
 * role. The site it serves starts in the approved colour ({@see LmsSiteProfile::SIGNUP_COLOR}), which
 * the trainer can change.
 *
 * One email, one account. Whoever proves an email that already owns a course platform is handed
 * that one again, from any device and however many times they ask.
 */
final class TrainerSignup
{
    /** What the visitor's request must carry to be read as this product, and not the trial. */
    public const INTENT = 'courses';

    /**
     * The demo side's own addresses, never a client's: the trials' `try-…` ({@see TrialAcademies::reserve()})
     * and the fixed demo academies' `demo-…` (QuranDemo / CentreDemo), which a visitor could otherwise
     * take on a database where that demo is not built — and then the demo could not be built at all.
     */
    private const DEMO_ADDRESS = '/^(try|demo)(-|$)/';

    /** What the Super Admin's form gives a new course-platform client. */
    private const CURRENCY = 'EGP';

    private const TIMEZONE = 'Africa/Cairo';

    private const ACADEMY_TYPE = 'QURAN';

    public function __construct(private readonly ModuleBilling $modules) {}

    /** Off until the platform opens it (`WEB_COURSE_SIGNUP`), and only where the trial door itself works. */
    public static function enabled(): bool
    {
        return (bool) config('billing.web_course_signup') && WebTrials::enabled();
    }

    /**
     * What a new sign-up must send. Nothing here names a module, a price, a role or a trial length:
     * a field that is not listed never reaches {@see enter()}.
     *
     * @return array<string, list<mixed>>
     */
    public static function rules(): array
    {
        return [
            'intent' => ['required', Rule::in([self::INTENT])],
            'email' => ['required', 'email:rfc', 'max:180'],
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'phone' => ['required', 'string', 'min:6', 'max:32'],
            'academy' => ['required', 'string', 'min:2', 'max:120'],
            'subdomain' => [
                'required', 'string', 'min:'.Subdomain::MIN, 'max:'.Subdomain::MAX, 'regex:'.Subdomain::PATTERN,
                'not_regex:/^xn--/i', 'not_regex:'.self::DEMO_ADDRESS, Rule::notIn(Subdomain::RESERVED),
            ],
            'password' => ['required', 'string', 'min:8', 'max:255'],
            'locale' => ['nullable', Rule::in(['ar', 'en'])],
            'consent' => ['accepted'],
            'website' => ['prohibited'],
        ];
    }

    /** Is this address already somebody's? Asked before the code goes out, and again when it is typed. */
    public static function addressTaken(string $handle): bool
    {
        return self::platform(fn (): bool => DB::table('academies')->where('subdomain', $handle)->exists());
    }

    /**
     * The course platform this email owns, '' when the email signs in to something else (a school,
     * a staff login, the platform itself), null when nobody signs in with it.
     */
    public static function workspace(string $email): ?string
    {
        return self::platform(function () use ($email): ?string {
            $user = DB::selectOne('select id, academy_id from app.auth_find_by_email(?)', [$email]);
            if ($user === null) {
                return null;
            }
            $owns = $user->academy_id !== null && collect(DB::select('select role, academy_id from app.auth_user_roles(?::uuid)', [$user->id]))
                ->contains(fn (object $r): bool => $r->role === 'ACADEMY_OWNER' && (string) $r->academy_id === (string) $user->academy_id);

            return $owns && DB::table('academies')->where('id', $user->academy_id)->value('client_type') === 'LMS'
                ? (string) $user->academy_id
                : '';
        });
    }

    /**
     * What the proved email leads to. `$data` is what the code unlocked: a whole sign-up (it has a
     * `subdomain`), or only the email of someone asking for the way back.
     *
     * @param  array<string, mixed>  $data
     * @return array{status: 'READY', academyId: string, existing: bool}|array{status: 'NONE'|'ACCOUNT_EXISTS'|'ADDRESS_TAKEN'}
     */
    public function enter(array $data, string $email): array
    {
        $new = isset($data['subdomain']);
        $mine = self::workspace($email);
        if ($mine === null && $new) {
            try {
                $made = $this->open($data, $email);
            } catch (UniqueConstraintViolationException) {
                // Taken between our look and our write. Everything we wrote went with the transaction.
                $made = null;
            }
            if (is_string($made)) {
                return ['status' => 'READY', 'academyId' => $made, 'existing' => false];
            }
            $mine = self::workspace($email);
            if ($mine === null) {
                return ['status' => 'ADDRESS_TAKEN'];
            }
        }

        return match (true) {
            $mine === null => ['status' => 'NONE'],
            $mine === '' => ['status' => $new ? 'ACCOUNT_EXISTS' : 'NONE'],
            default => ['status' => 'READY', 'academyId' => $mine, 'existing' => true],
        };
    }

    /**
     * Where the account stands, for the page that shows the way in: READY with where to sign in and
     * as whom, or EXPIRED once the trial is over and nothing was paid. Never a password: the only
     * one there is, is the one the trainer chose.
     *
     * The way in is the platform's own sign-in, not `<address>/login`: on a course platform's
     * address that path is the learners' sign-in (the web middleware serves the course site there).
     *
     * @return array<string, string|null>
     */
    public static function state(string $academyId, string $email): array
    {
        return Tenancy::withContext(self::system($academyId), function () use ($academyId, $email): array {
            $status = DB::table('academies')->where('id', $academyId)->value('status');
            $sub = DB::table('module_subscriptions')->where('academy_id', $academyId)->where('module', 'LMS')
                ->where('status', 'ACTIVE')->first(['is_trial', 'trial_end']);
            $trialEnd = $sub !== null && $sub->is_trial && $sub->trial_end !== null ? CarbonImmutable::parse($sub->trial_end) : null;
            if ($status === null || $status === 'SUSPENDED' || $sub === null || ($trialEnd !== null && ! $trialEnd->isFuture())) {
                return ['status' => 'EXPIRED'];
            }

            return [
                'status' => 'READY',
                'url' => AcademyUrl::platform().'/login',
                'user' => $email,
                'password' => null,
                'expires' => $trialEnd?->toIso8601String(),
            ];
        });
    }

    /** A ticket opens one account's way in, for whoever just proved its email ({@see WebTrials::ticket()}). */
    public static function ticket(string $academyId, string $email, int $seconds): string
    {
        $ticket = Str::random(64);
        Cache::put('course-ticket:'.hash('sha256', $ticket), [$academyId, $email], $seconds);

        return $ticket;
    }

    /** @return array{0: string, 1: string}|null the academy and the email the ticket was given for */
    public static function byTicket(string $ticket): ?array
    {
        $entry = Cache::get('course-ticket:'.hash('sha256', $ticket));

        return is_array($entry) && count($entry) === 2 ? [(string) $entry[0], (string) $entry[1]] : null;
    }

    /** The address to keep, by mail. It carries no password and no link that signs anybody in. */
    public static function welcome(string $academyId, string $email): void
    {
        try {
            $state = self::state($academyId, $email);
            if ($state['status'] !== 'READY') {
                return;
            }
            $lines = [
                'منصة كورساتك جاهزة. ادخل من هنا ببريدك وكلمة المرور اللي اخترتها:',
                (string) $state['url'],
                'لو ضاع منك الرابط، افتح الصفحة دي واختار «ارجع لمنصتك» واكتب نفس البريد:',
                AcademyUrl::platform().'/contact?intent=trial&product=courses',
                '',
                'Your course platform is ready. Sign in at the first link with your email and the password you chose.',
            ];
            Mail::mailer('trial')->raw(implode("\n", $lines), fn ($m) => $m->to($email)->subject('Acadmyq · منصة كورساتك جاهزة'));
        } catch (Throwable $e) {
            // SMTP errors may include the address or authentication exchange.
            logger()->warning('Course platform welcome email failed', ['exception' => $e::class]);
        }
    }

    /**
     * Make the account: the client, its owner, the owner's role, the course module on trial and the
     * office's note of who signed up. One transaction, so a failure anywhere leaves none of it.
     *
     * @param  array<string, mixed>  $data
     * @return string|null the new academy's id, or null when the email or the address was taken first
     */
    private function open(array $data, string $email): ?string
    {
        $academyId = (string) Str::uuid();
        $handle = (string) $data['subdomain'];

        return Tenancy::withContext(self::system($academyId), function () use ($academyId, $handle, $data, $email): ?string {
            // Two requests for one email (a double click, two tabs) take turns here; the second finds the first's account.
            DB::select('select pg_advisory_xact_lock(hashtext(?))', ['trainer-signup:'.$email]);
            if (DB::selectOne('select id from app.auth_find_by_email(?)', [$email]) !== null
                || DB::table('academies')->where('subdomain', $handle)->exists()) {
                return null;
            }

            $typeId = DB::table('academy_types')->where('code', self::ACADEMY_TYPE)->value('id')
                ?? DB::table('academy_types')->orderBy('created_at')->value('id');
            if ($typeId === null) {
                throw new RuntimeException('No academy type to open a course platform under.');
            }

            DB::table('academies')->insert([
                'id' => $academyId,
                'name' => trim((string) $data['academy']),
                'academy_type_id' => $typeId,
                'client_type' => 'LMS',
                'status' => 'TRIAL',
                'plan_id' => null,
                'default_currency' => self::CURRENCY,
                'timezone' => self::TIMEZONE,
                'subdomain' => $handle,
            ]);
            Audit::log('academy.create', 'academy', $academyId, $academyId, Audit::SYSTEM_ACTOR_ID, 'SUPER_ADMIN', after: [
                'name' => trim((string) $data['academy']),
                'client_type' => 'LMS',
                'subdomain' => $handle,
                'source' => 'web_signup',
            ]);

            $ownerId = (string) Str::uuid();
            DB::table('users')->insert([
                'id' => $ownerId,
                'academy_id' => $academyId,
                'full_name' => trim((string) $data['name']),
                'email' => $email,
                'phone' => trim((string) $data['phone']),
                'password' => (string) $data['password'], // hashed before the code went out
                'is_active' => true,
                'email_verified_at' => now(),
                'preferred_locale' => $data['locale'] ?? 'ar',
            ]);
            DB::table('user_roles')->insert([
                'id' => (string) Str::uuid(),
                'user_id' => $ownerId,
                'academy_id' => $academyId,
                'role' => 'ACADEMY_OWNER',
            ]);
            Audit::log('role.assign', 'user_role', $ownerId, $academyId, Audit::SYSTEM_ACTOR_ID, 'SUPER_ADMIN', after: [
                'role' => 'ACADEMY_OWNER',
                'email' => $email,
                'source' => 'web_signup',
            ]);

            // The course platform's own trial: its length and its caps from `lms.trial`, no price. The
            // caps are the trial's, not the client's: they go when the office activates the plan.
            $this->modules->startTrial($academyId, 'LMS', (int) config('lms.trial.days', 7));
            $sub = $this->modules->setTrialLimits($academyId, 'LMS', (array) config('lms.trial.limits', []))
                ?? throw new RuntimeException('The course module was not opened.');
            Audit::log('module_subscription.enabled', 'module_subscription', $sub->id, $academyId, Audit::SYSTEM_ACTOR_ID, 'SUPER_ADMIN', after: [
                'module' => 'LMS',
                'mode' => 'trial',
                'trial_end' => $sub->trial_end,
                'trial_limits' => (array) config('lms.trial.limits', []),
                'source' => 'web_signup',
            ]);

            // The site opens in the approved look. Only the colour is written, as this client's own
            // setting: every word and picture stays the template's until the trainer writes theirs.
            DB::table('lms_site_profiles')->insert([
                'academy_id' => $academyId,
                'content' => json_encode(['brand' => ['color' => LmsSiteProfile::SIGNUP_COLOR]]),
            ]);

            // For the office to follow up. It names no trial account, so "delete trial" has nothing to act on.
            $leadId = (string) Str::uuid();
            DB::table('sales_leads')->insert([
                'id' => $leadId,
                'name' => trim((string) $data['name']),
                'academy_name' => trim((string) $data['academy']),
                'phone' => trim((string) $data['phone']),
                'kind' => 'COURSES',
                'source' => 'WEBSITE',
                'stage' => 'TRIAL',
                'note' => 'Course platform · '.$email,
            ]);
            DB::table('sales_lead_events')->insert([
                'lead_id' => $leadId,
                'kind' => 'TRIAL',
                'body' => 'Opened their own course platform: '.trim((string) $data['academy']).' ('.$handle.')',
            ]);

            return $academyId;
        });
    }

    private static function system(string $academyId): AuthContext
    {
        return new AuthContext(Audit::SYSTEM_ACTOR_ID, $academyId, 'SUPER_ADMIN', []);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $task
     * @return T
     */
    private static function platform(callable $task): mixed
    {
        return DB::transaction(function () use ($task) {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            return $task();
        });
    }
}
