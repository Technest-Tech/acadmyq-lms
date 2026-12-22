<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\Lms\LmsMail;
use App\Support\AuthContext;
use App\Support\Lms\PeriodOversight;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * Tells a trainer by email where their plan stands (docs/lms/v1 — notifications):
 *
 *   trial about to end        once, from the day the dashboard starts warning
 *   paid period about to end  once when the warning starts, once more in the last three days
 *   trial ended / period ended, not renewed   once, in the days right after
 *
 * "Once" is per period: the key carries the period's end, so a renewal starts a clean count. An end
 * older than RECENT_DAYS is never mailed — the first run on a server must not write to every client
 * whose trial ran out months ago.
 */
final class SendLmsPlanMail extends Command
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    private const RECENT_DAYS = 3;

    private const LAST_CALL_DAYS = 3;

    protected $signature = 'lms:plan-mail {--dry-run : List what would be sent, send nothing}';

    protected $description = 'Email course-platform trainers whose trial or paid period is ending or has just ended';

    public function handle(LmsMail $mail): int
    {
        if (! config('lms.mail.enabled', true)) {
            $this->info('Course-site email is off (LMS_MAIL=false).');

            return self::SUCCESS;
        }

        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            $periods = PeriodOversight::all();
        } finally {
            TenantContext::clear();
        }

        $sent = 0;
        foreach ($periods as $academyId => $period) {
            $due = $this->due($period['standing']);
            if ($due === null) {
                continue;
            }
            [$template, $stage, $at] = $due;

            $key = "lms.plan_mail.{$academyId}.{$stage}.".Carbon::parse($at)->utc()->format('Ymd');
            if (Cache::has($key)) {
                continue;
            }

            $this->line("{$academyId}  {$template}  {$at}");
            if ($this->option('dry-run')) {
                continue;
            }

            try {
                $ctx = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: (string) $academyId, role: 'SUPER_ADMIN', permissions: []);
                Tenancy::withContext($ctx, function () use ($mail, $academyId, $template, $period, $at): void {
                    $days = (int) ($period['standing']['days_left'] ?? 0);
                    $ending = str_ends_with($template, '_ending');
                    $mail->owner((string) $academyId, $template, [], [
                        'path' => '/lms/plan',
                        'localized' => fn (string $locale): array => [
                            'vars' => ['days' => self::days($days, $locale)],
                            'facts' => $ending ? [['ends', LmsMail::day($at, (string) $academyId, $locale)]] : [],
                        ],
                    ]);
                });
                Cache::put($key, true, now()->addDays(120));
                $sent++;
            } catch (Throwable $e) {
                // One academy's trouble does not stop the others; it is tried again tomorrow.
                logger()->error('A plan email could not be queued', ['academy_id' => $academyId, 'error' => $e->getMessage()]);
            }
        }

        $this->info("Plan emails queued for {$sent} trainer site(s).");

        return self::SUCCESS;
    }

    /**
     * @param  array{state: string, ends_at: ?string, days_left: ?int, since: ?string, warn: bool}  $standing
     * @return array{0: string, 1: string, 2: string}|null template, stage of the dedupe key, the date it is about
     */
    private function due(array $standing): ?array
    {
        $state = $standing['state'];

        if (in_array($state, ['trial', 'active'], true)) {
            if (! $standing['warn'] || $standing['ends_at'] === null) {
                return null;
            }
            if ($state === 'trial') {
                return ['owner_trial_ending', 'trial_ending', $standing['ends_at']];
            }
            $last = (int) $standing['days_left'] <= self::LAST_CALL_DAYS;

            return ['owner_plan_ending', $last ? 'plan_last_call' : 'plan_ending', $standing['ends_at']];
        }

        if (in_array($state, ['trial_ended', 'ended'], true)) {
            $since = $standing['since'];
            if ($since === null || Carbon::parse($since)->lt(now()->subDays(self::RECENT_DAYS))) {
                return null;
            }

            return $state === 'trial_ended'
                ? ['owner_trial_ended', 'trial_ended', $since]
                : ['owner_plan_ended', 'plan_ended', $since];
        }

        return null;
    }

    /** "3 days" the way each language says it. */
    public static function days(int $n, string $locale): string
    {
        $n = max(1, $n);
        if ($locale === 'en') {
            return $n === 1 ? '1 day' : "{$n} days";
        }

        return match (true) {
            $n === 1 => 'يوم واحد',
            $n === 2 => 'يومين',
            $n <= 10 => "{$n} أيام",
            default => "{$n} يوماً",
        };
    }
}
