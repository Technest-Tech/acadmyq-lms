<?php

declare(strict_types=1);

namespace App\Jobs;

use App\Services\SubstituteStatements;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AuthContext;
use App\Support\Substitutes;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Carbon\CarbonImmutable;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;

/**
 * Every Saturday from 10:00 academy time, each substitute gets last week's statement (Saturday →
 * Friday) on WhatsApp: backup hours and leave-cover hours apart, each kind's total and the grand
 * total (أنا مسلم, support request #2). Only where the academy switched the weekly statement on
 * (`academy_settings.substitute_weekly_whatsapp`), and only to a substitute who earned something.
 *
 * Runs hourly, so one schedule line serves every academy clock: an academy is handled from its own
 * Saturday 10:00 until the day ends. A statement is sent once — the send log's dedupe key holds the
 * teacher and the week — so the later hours of the day only pick up what failed safely before.
 */
final class SendSubstituteWeeklyStatementsJob implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    public const SEND_HOUR = 10;

    public function __construct(
        private readonly ?string $onlyAcademyId = null,
        private readonly ?string $now = null,
    ) {}

    /** @return array<string, int> academyId → statements sent */
    public function handle(SubstituteStatements $statements, WhatsAppSender $sender): array
    {
        $results = [];
        foreach ($this->targetAcademies() as $academy) {
            $academyId = (string) $academy->id;
            $local = ($this->now !== null ? CarbonImmutable::parse($this->now) : CarbonImmutable::now())->setTimezone((string) ($academy->timezone ?: 'UTC'));
            if (! $local->isSaturday() || $local->hour < self::SEND_HOUR) {
                continue;
            }

            $ctx = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []);
            try {
                $results[$academyId] = Tenancy::withContext($ctx, function () use ($academy, $academyId, $local, $statements, $sender): int {
                    if (! Substitutes::settings($academyId)['weekly_whatsapp']) {
                        return 0;
                    }

                    // The week that ended yesterday (Friday).
                    [$from, $to] = SubstituteStatements::weekOf($local->subDay());
                    $report = $statements->report($academyId, $from, $to);

                    $sent = 0;
                    foreach ($report['teachers'] as $teacher) {
                        if ($teacher['total_minor'] <= 0 && $teacher['backup']['lessons'] + $teacher['leave']['lessons'] === 0) {
                            continue;
                        }
                        $res = $sender->sendOrLink($academyId, (string) ($teacher['teacher_phone'] ?? ''), $statements->message($teacher, $from, $to, (string) $academy->name), [
                            'automation_type' => 'SUBSTITUTE_WEEKLY',
                            'recipient_kind' => 'TEACHER',
                            'recipient_id' => $teacher['teacher_id'],
                            'template_key' => 'SUBSTITUTE_WEEKLY',
                            'ref_type' => 'teacher',
                            'ref_id' => $teacher['teacher_id'],
                            'dedupe_key' => "substitute-week:{$teacher['teacher_id']}:{$from}",
                        ]);
                        $sent += $res['sent'] ? 1 : 0;
                    }

                    return $sent;
                });
            } catch (\Throwable $e) {
                report($e); // one academy's failure never stops the others
                $results[$academyId] = 0;
            }
        }

        return $results;
    }

    /** @return list<object> */
    private function targetAcademies(): array
    {
        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            // The switch itself is read inside each academy's own context: academy_settings is
            // tenant-scoped, so a platform-wide join here would see no rows at all.
            return DB::table('academies')
                ->whereIn('status', ['ACTIVE', 'TRIAL'])
                ->when($this->onlyAcademyId !== null, fn ($q) => $q->where('id', $this->onlyAcademyId))
                ->orderBy('id')
                ->get(['id', 'name', 'timezone'])
                ->all();
        } finally {
            TenantContext::clear();
        }
    }
}
