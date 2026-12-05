<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\StudentWindDown;
use App\Support\AuthContext;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * A student stopped until a date comes back on that date (support #5, أنا مسلم): every hour, in
 * each academy, the stopped students whose `resume_on` has arrived — by the academy's own calendar
 * day — are reactivated exactly as the desk's button does it ({@see StudentWindDown::bringBack()}).
 * Idempotent: a student brought back has no `resume_on` left.
 *
 *   php artisan students:resume-paused [--academy=<uuid>]
 */
final class ResumePausedStudents extends Command
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    protected $signature = 'students:resume-paused {--academy= : Limit to one academy id}';

    protected $description = 'Bring back the students whose timed stop ends today.';

    public function handle(StudentWindDown $windDown): int
    {
        $total = 0;
        foreach ($this->academies() as $academyId => $timezone) {
            $ctx = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []);
            $today = Carbon::now($timezone)->toDateString();

            $total += Tenancy::withContext($ctx, function () use ($academyId, $today, $windDown): int {
                $due = DB::table('students')
                    ->whereNotNull('deleted_at')->whereNotNull('resume_on')
                    ->where('resume_on', '<=', $today)
                    ->get();
                foreach ($due as $student) {
                    $windDown->bringBack($student, $academyId, null, 'SUPER_ADMIN', 'resume_on');
                }

                return $due->count();
            });
        }

        $this->info("Brought back {$total} students.");

        return self::SUCCESS;
    }

    /** @return array<string, string> id => timezone */
    private function academies(): array
    {
        TenantContext::apply(userId: self::SYSTEM_USER_ID, academyId: null, role: 'SUPER_ADMIN', local: false);
        try {
            return DB::table('academies')
                ->when($this->option('academy'), fn ($q, $id) => $q->where('id', $id))
                ->where('status', 'ACTIVE')
                ->pluck('timezone', 'id')
                ->mapWithKeys(fn ($tz, $id) => [(string) $id => (string) ($tz ?: 'UTC')])
                ->all();
        } finally {
            TenantContext::clear();
        }
    }
}
