<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Http\Controllers\Scheduling\Concerns\InteractsWithScheduling;
use App\Support\TrialBooking;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;

/**
 * Is a teacher free at this hour? The same clash check the calendar warns with (lessons, trials and
 * group lessons, and the hours the teacher declared), asked before the sales assistant books a
 * trial: the page only warns, since a person may know better; the assistant does not book over
 * anything. Runs inside {@see ActAs::desk}. The rows themselves are {@see TrialBooking}'s.
 */
final class TeacherTime
{
    use InteractsWithScheduling;

    /**
     * Why the hour does not suit the teacher, in a few words for the assistant, or null when it does.
     *
     * @param  ?string  $exceptTrial  a trial that would be moved by this booking: not a clash with itself
     */
    public function clash(string $teacherId, CarbonImmutable $startUtc, int $minutes, string $zone, ?string $exceptTrial = null): ?string
    {
        foreach ($this->schedulingWarnings($teacherId, Carbon::instance($startUtc), $minutes, $zone, excludeTrialId: $exceptTrial) as $warning) {
            if ($warning['type'] === 'conflict') {
                $at = array_map(function (array $c) use ($zone): string {
                    $start = CarbonImmutable::parse((string) $c['scheduled_at_utc'])->setTimezone($zone);

                    return $start->format('H:i').'–'.$start->addMinutes((int) $c['duration_minutes'])->format('H:i');
                }, (array) ($warning['detail'] ?? []));

                return 'BUSY, teaching '.implode(', ', array_unique($at));
            }
            if ($warning['type'] === 'availability') {
                return 'outside the hours they declared';
            }
        }

        return null;
    }
}
