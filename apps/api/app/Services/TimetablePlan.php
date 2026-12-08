<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Entitlement;
use App\Support\RecurrenceCalculator;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * What the timetables SAY will happen, for an academy that types every lesson by hand
 * (`manual_lessons`, {@see SessionGenerator::MANUAL_CAPABILITY}).
 *
 * Such an academy has no generated lessons: nothing to mark, nothing a bill is built from. But its
 * office still plans the day from the weekly timetables, so the calendar and the WhatsApp day
 * message read them here — as information only. Nothing in this class writes, and what it returns
 * is never a `sessions` row: no attendance, no report, no package hour, no invoice line.
 *
 * The rules are the generator's own ({@see SessionGenerator::generateForSchedule}): an active
 * timetable, not deleted, of a student who was not removed, from its start date on, holidays out.
 * One thing more: a timetable hour the office has already typed a real lesson over (same student,
 * overlapping time) is left out, so the hour is never shown twice.
 */
final class TimetablePlan
{
    public function __construct(private readonly Holidays $holidays = new Holidays) {}

    /** Does this academy read its timetables as a plan (it holds `manual_lessons`)? */
    public static function enabledFor(string $academyId): bool
    {
        return in_array(SessionGenerator::MANUAL_CAPABILITY, Entitlement::resolve($academyId)['capabilities'] ?? [], true);
    }

    /**
     * The timetable hours inside `[fromUtc, toUtc]`, in time order.
     *
     * @return list<array{id:string, schedule_id:string, slot_id:string, student_id:string, teacher_id:string,
     *   student_name:?string, teacher_name:?string, course:?string, scheduled_at_utc:Carbon, duration_minutes:int}>
     */
    public function between(string $academyId, Carbon $fromUtc, Carbon $toUtc, ?string $teacherId = null, ?string $studentId = null): array
    {
        $schedules = DB::table('schedules as sc')
            ->join('students as st', 'st.id', '=', 'sc.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'sc.teacher_id')
            ->where('sc.academy_id', $academyId)
            ->where('sc.is_active', true)
            ->whereNull('sc.deleted_at')
            ->whereNull('st.deleted_at')
            ->when($teacherId !== null, fn ($q) => $q->where('sc.teacher_id', $teacherId))
            ->when($studentId !== null, fn ($q) => $q->where('sc.student_id', $studentId))
            ->get([
                'sc.id', 'sc.student_id', 'sc.teacher_id', 'sc.timezone', 'sc.start_date',
                'st.full_name as student_name', 'te.full_name as teacher_name',
            ]);
        if ($schedules->isEmpty()) {
            return [];
        }

        $slots = DB::table('schedule_slots')
            ->whereIn('schedule_id', $schedules->pluck('id')->all())
            ->orderBy('id')
            ->get(['id', 'schedule_id', 'weekday', 'start_time_local', 'duration_minutes', 'course'])
            ->groupBy('schedule_id');

        // Real lessons already typed in the window (a little wider, for one that started before it).
        $typed = DB::table('sessions')
            ->where('academy_id', $academyId)
            ->whereIn('student_id', $schedules->pluck('student_id')->unique()->all())
            ->where('status', '!=', 'RESCHEDULED')
            ->whereNull('hidden_at')
            ->whereBetween('scheduled_at_utc', [
                $fromUtc->copy()->subDay()->format('Y-m-d H:i:sP'),
                $toUtc->format('Y-m-d H:i:sP'),
            ])
            ->get(['student_id', 'scheduled_at_utc', 'duration_minutes'])
            ->groupBy('student_id')
            ->map(fn ($rows) => $rows->map(function ($r) {
                $start = Carbon::parse($r->scheduled_at_utc)->utc();

                return [$start->getTimestamp(), $start->getTimestamp() + ((int) $r->duration_minutes) * 60];
            })->all());

        $out = [];
        foreach ($schedules as $schedule) {
            $own = $slots->get($schedule->id);
            if ($own === null) {
                continue;
            }
            $timezone = (string) $schedule->timezone;
            $courses = [];
            $shaped = $own->map(function ($s) use (&$courses) {
                $courses[(string) $s->id] = $s->course;

                return [
                    'id' => (string) $s->id,
                    'weekday' => (int) $s->weekday,
                    'start_time_local' => (string) $s->start_time_local,
                    'duration_minutes' => (int) $s->duration_minutes,
                ];
            })->all();

            // Local days that can hold an instant of the window, one day of slack on each side.
            $from = $fromUtc->copy()->setTimezone($timezone)->subDay()->format('Y-m-d');
            $to = $toUtc->copy()->setTimezone($timezone)->addDay()->format('Y-m-d');
            if ($schedule->start_date !== null) {
                $from = max($from, Carbon::parse($schedule->start_date)->format('Y-m-d'));
            }
            if ($from > $to) {
                continue;
            }

            foreach (RecurrenceCalculator::occurrences($shaped, $timezone, $from, $to) as $o) {
                /** @var Carbon $at */
                $at = $o['scheduled_at_utc'];
                if ($at->lessThan($fromUtc) || $at->greaterThan($toUtc)) {
                    continue;
                }
                if ($this->holidays->isClosed($academyId, $o['occurrence_local_date'])) {
                    continue;
                }
                $start = $at->getTimestamp();
                $end = $start + ((int) $o['duration_minutes']) * 60;
                foreach ($typed->get($schedule->student_id, []) as [$s, $e]) {
                    if ($s < $end && $e > $start) {
                        continue 2;
                    }
                }

                $out[] = [
                    'id' => 'plan:'.$o['slot_id'].':'.$o['occurrence_local_date'],
                    'schedule_id' => (string) $schedule->id,
                    'slot_id' => (string) $o['slot_id'],
                    'student_id' => (string) $schedule->student_id,
                    'teacher_id' => (string) $schedule->teacher_id,
                    'student_name' => $schedule->student_name,
                    'teacher_name' => $schedule->teacher_name,
                    'course' => $courses[(string) $o['slot_id']] ?? null,
                    'scheduled_at_utc' => $at->copy()->utc(),
                    'duration_minutes' => (int) $o['duration_minutes'],
                ];
            }
        }

        usort($out, fn (array $a, array $b) => [$a['scheduled_at_utc']->getTimestamp(), $a['id']] <=> [$b['scheduled_at_utc']->getTimestamp(), $b['id']]);

        return $out;
    }
}
