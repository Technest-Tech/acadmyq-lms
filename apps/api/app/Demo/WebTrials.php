<?php

declare(strict_types=1);

namespace App\Demo;

use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use App\Support\WebTrialAccess;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Throwable;

/**
 * The trials visitors open for themselves on acadmyq.com, and the way back to one.
 *
 * A TICKET opens one trial's login details. It is only ever given to someone who proved the email
 * address is theirs: the page gets one after the code, and the "your academy is ready" message
 * carries one in its link.
 */
final class WebTrials
{
    /** How long an open page may keep asking. */
    public const PAGE_TTL = 900;

    /** How long the link in the "ready" message works. After that, a fresh code does the same job. */
    public const MAIL_TTL = 86400;

    public static function enabled(): bool
    {
        if (! config('billing.web_trial')) {
            return false;
        }
        $smtp = config('mail.mailers.trial');

        return filled($smtp['host'] ?? null) && filled($smtp['username'] ?? null)
            && filled($smtp['password'] ?? null) && $smtp['port'] > 0 && $smtp['port'] <= 65535
            && filter_var($smtp['from']['address'] ?? '', FILTER_VALIDATE_EMAIL);
    }

    public static function ticket(string $academyId, int $seconds): string
    {
        $ticket = Str::random(64);
        Cache::put('trial-ticket:'.hash('sha256', $ticket), $academyId, $seconds);

        return $ticket;
    }

    /** The trial this address opened last, with whether it is recent enough to block another one. */
    public static function latest(string $email): ?object
    {
        return self::platform(fn () => DB::table('sales_leads')
            ->select('*')->selectRaw("created_at > now() - interval '30 days' as recent")
            ->where('web_trial_email', $email)->latest('created_at')->first());
    }

    public static function byTicket(string $ticket): ?object
    {
        $academyId = Cache::get('trial-ticket:'.hash('sha256', $ticket));

        return $academyId === null ? null : self::platform(
            fn () => DB::table('sales_leads')->where('trial_academy_id', $academyId)->first(),
        );
    }

    /**
     * Where a trial stands: BUILDING, READY (with the login details), FAILED, EXPIRED, or REMOVED
     * once the office has deleted it. Read off the academy itself, not the lead's copy of the date,
     * so a trial the office extended or a client who subscribed is never told it is over.
     *
     * @return array<string, string|null>
     */
    public static function state(object $lead): array
    {
        if ($lead->trial_academy_id === null) {
            return ['status' => 'REMOVED'];
        }
        if ($lead->trial_status !== 'READY') {
            return ['status' => $lead->trial_status === 'BUILDING' ? 'BUILDING' : 'FAILED'];
        }
        $id = (string) $lead->trial_academy_id;

        return Tenancy::withContext(new AuthContext(Audit::SYSTEM_ACTOR_ID, $id, 'SUPER_ADMIN', []), function () use ($id, $lead): array {
            $status = DB::table('academies')->where('id', $id)->value('status');
            if ($status === null || $status === 'SUSPENDED' || WebTrialAccess::expired($id)) {
                return ['status' => 'EXPIRED'];
            }
            $end = DB::table('module_subscriptions')->where('academy_id', $id)->where('module', 'MANAGEMENT')
                ->where('status', 'ACTIVE')->where('is_trial', true)->value('trial_end');
            // A trial ticket can outlive conversion. Never return credentials unless
            // the management trial itself is still active, even with a fresh OTP.
            $inTrial = $end !== null && CarbonImmutable::parse($end)->isFuture();
            $user = $inTrial ? DB::selectOne('select password from app.auth_find_by_email(?)', [$lead->trial_email]) : null;
            // They may have chosen their own password since. The one we kept would only mislead them.
            $same = $user !== null && Hash::check((string) $lead->trial_password, (string) $user->password);

            return [
                'status' => 'READY',
                'url' => AcademyUrl::origin($id).'/login',
                'user' => $lead->trial_email,
                'password' => $same ? $lead->trial_password : null,
                'expires' => $inTrial ? CarbonImmutable::parse($end)->toIso8601String() : null,
            ];
        });
    }

    /**
     * Tell the visitor how the build ended, so nobody has to keep the page open. The message never
     * carries the password: its link opens the details, and stops working after {@see MAIL_TTL}.
     */
    public static function announce(string $leadId): void
    {
        if (! self::enabled()) {
            return;
        }
        $lead = self::platform(fn () => DB::table('sales_leads')->where('id', $leadId)->first());
        if ($lead === null || blank($lead->web_trial_email)) {
            return;
        }
        $page = AcademyUrl::platform().'/contact?intent=trial';
        [$subject, $lines] = match ($lead->trial_status) {
            'READY' => ['Acadmyq · أكاديميتك التجريبية جاهزة', [
                'أكاديميتك «'.$lead->trial_name.'» جاهزة. بيانات الدخول هنا:',
                $page.'#trial='.self::ticket((string) $lead->trial_academy_id, self::MAIL_TTL),
                'الرابط شغال ٢٤ ساعة. بعد كده افتح صفحة التجربة، اختار «ارجع لتجربتك» واكتب نفس البريد.',
                '',
                'Your trial academy is ready. The link above opens your sign-in details and works for 24 hours.',
            ]],
            'FAILED' => ['Acadmyq · تجهيز أكاديميتك التجريبية', [
                'معرفناش نجهز أكاديميتك المرة دي. جرّب تاني من هنا بنفس البريد، أو كلّمنا:',
                $page,
                '',
                'We couldn’t set up your trial academy. Please try again from the link above, or contact us.',
            ]],
            default => [null, []],
        };
        if ($subject === null) {
            return;
        }
        try {
            Mail::mailer('trial')->raw(implode("\n", $lines), fn ($m) => $m->to($lead->web_trial_email)->subject($subject));
        } catch (Throwable $e) {
            // SMTP errors may include the address or authentication exchange.
            logger()->warning('Trial result email failed', ['exception' => $e::class]);
        }
    }

    /**
     * @template T
     *
     * @param  callable(): T  $task
     * @return T
     */
    public static function platform(callable $task): mixed
    {
        return DB::transaction(function () use ($task) {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            return $task();
        });
    }
}
