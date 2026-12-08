<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * What the WhatsApp assistant says ({@see Assistant}): the academy's day, read the moment it is
 * asked for and written as plain WhatsApp text. "Today" is the academy's own day, whatever the
 * server clock says. Runs inside the caller's tenant context.
 *
 * Every method returns the messages to send, in order: a long list is cut into several messages
 * rather than one that WhatsApp folds behind "read more".
 */
final class AssistantReport
{
    /** Lines per message, and how many messages one answer may take. */
    private const LINES_PER_MESSAGE = 40;

    private const MAX_MESSAGES = 4;

    private const SESSION_LABELS = [
        'SCHEDULED' => 'لم تُسجَّل',
        'ATTENDED' => 'حضر',
        'FREE' => 'حضر (مجانية)',
        'ABSENT_UNEXCUSED' => 'غياب بدون عذر',
        'ABSENT_EXCUSED' => 'غياب بعذر',
        'CANCELLED_BY_TEACHER' => 'ملغاة من المعلم',
        'CANCELLED_BY_STUDENT' => 'ملغاة من الطالب',
        'RESCHEDULED' => 'مؤجلة',
    ];

    private const TRIAL_LABELS = [
        'SCHEDULED' => 'لم تُسجَّل',
        'COMPLETED' => 'تمت',
        'CONVERTED' => 'تمت واشترك',
        'NO_SHOW' => 'لم يحضر',
        'CANCELLED' => 'ملغاة',
    ];

    /** The list of what can be asked, sent on "قائمة" and when the group is made. */
    public function menu(): string
    {
        return implode("\n", [
            '*مساعد الأكاديمية*',
            'اكتب رقم الطلب أو اسمه:',
            '1 - جدول حصص اليوم (الطالب والمعلم والوقت)',
            '2 - حصص التجريبي اليوم',
            '3 - حالة كل حصة اليوم',
            '4 - الحصص التي انتهت ولم تُسجَّل',
            '0 - هذه القائمة',
        ]);
    }

    /**
     * The day's calendar, for whoever arranges it: every lesson as time, student and teacher (with
     * its outcome once it has one) under one line of totals, then the trials the same way.
     *
     * @return list<string>
     */
    public function summary(string $academyId, CarbonImmutable $now, bool $lessons = true, bool $trials = true): array
    {
        $tz = $this->timezone($academyId);
        $messages = [];

        if ($lessons) {
            $rows = $this->lessons($academyId, $now, $tz);
            $by = $rows->countBy('status');
            $n = fn (string ...$statuses): int => (int) collect($statuses)->sum(fn (string $s) => $by[$s] ?? 0);
            $title = '*حصص اليوم* - '.$this->dayLabel($now, $tz).' ('.$rows->count().')';
            if ($rows->isEmpty()) {
                $messages[] = $title.'
'.'لا توجد حصص اليوم.';
            } else {
                $totals = 'حضر '.$n('ATTENDED', 'FREE').' | غياب '.$n('ABSENT_UNEXCUSED', 'ABSENT_EXCUSED')
                    .' | ملغاة '.$n('CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT').' | مؤجلة '.$n('RESCHEDULED').' | لم تُسجَّل '.$n('SCHEDULED');
                array_push($messages, ...$this->pages($title, $rows->map(fn (object $r): string => $this->calendarLine($r, $tz, self::SESSION_LABELS))->all(), $totals));
            }
        }

        if ($trials) {
            $rows = $this->trials($academyId, $now, $tz);
            $title = '*تجريبي اليوم* - '.$this->dayLabel($now, $tz).' ('.$rows->count().')';
            if ($rows->isEmpty()) {
                $messages[] = $title.'
'.'لا توجد حصص تجريبية اليوم.';
            } else {
                array_push($messages, ...$this->pages($title, $rows->map(fn (object $r): string => $this->calendarLine($r, $tz, self::TRIAL_LABELS))->all()));
            }
        }

        return $messages;
    }

    /**
     * Today's trials, one line each.
     *
     * @return list<string>
     */
    public function trialsToday(string $academyId, CarbonImmutable $now): array
    {
        $tz = $this->timezone($academyId);
        $rows = $this->trials($academyId, $now, $tz);
        $title = '*تجريبي اليوم* - '.$this->dayLabel($now, $tz).' ('.$rows->count().')';
        if ($rows->isEmpty()) {
            return [$title."\n".'لا توجد حصص تجريبية اليوم.'];
        }

        return $this->pages($title, $rows->map(fn (object $r): string => $this->line($r, $tz, self::TRIAL_LABELS))->all());
    }

    /**
     * Every lesson of the day with where it stands.
     *
     * @return list<string>
     */
    public function lessonStatuses(string $academyId, CarbonImmutable $now): array
    {
        $tz = $this->timezone($academyId);
        $rows = $this->lessons($academyId, $now, $tz);
        $title = '*حالة حصص اليوم* - '.$this->dayLabel($now, $tz).' ('.$rows->count().')';
        if ($rows->isEmpty()) {
            return [$title."\n".'لا توجد حصص اليوم.'];
        }

        return $this->pages($title, $rows->map(fn (object $r): string => $this->line($r, $tz, self::SESSION_LABELS, $now))->all());
    }

    /**
     * Today's lessons that are over and still have no outcome.
     *
     * @return list<string>
     */
    public function unmarked(string $academyId, CarbonImmutable $now): array
    {
        $tz = $this->timezone($academyId);
        $rows = $this->lessons($academyId, $now, $tz)
            ->filter(fn (object $r): bool => $r->status === 'SCHEDULED' && $this->endOf($r)->lessThanOrEqualTo($now))
            ->values();
        $title = '*حصص انتهت ولم تُسجَّل* - '.$this->dayLabel($now, $tz).' ('.$rows->count().')';
        if ($rows->isEmpty()) {
            return [$title."\n".'كل الحصص التي انتهت مسجَّلة.'];
        }

        return $this->pages($title, $rows->map(fn (object $r): string => $this->time($r, $tz).' - '.$this->name($r->student).' - '.$this->name($r->teacher))->all());
    }

    /** @return Collection<int, object> */
    private function lessons(string $academyId, CarbonImmutable $now, string $tz): Collection
    {
        [$from, $to] = $this->day($now, $tz);

        return DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->where('se.academy_id', $academyId)
            ->whereNull('se.hidden_at')
            ->where('se.scheduled_at_utc', '>=', $from)
            ->where('se.scheduled_at_utc', '<', $to)
            ->orderBy('se.scheduled_at_utc')->orderBy('se.id')
            ->get(['se.scheduled_at_utc', 'se.duration_minutes', 'se.status', 'st.full_name as student', 'te.full_name as teacher']);
    }

    /** @return Collection<int, object> */
    private function trials(string $academyId, CarbonImmutable $now, string $tz): Collection
    {
        [$from, $to] = $this->day($now, $tz);

        return DB::table('trials as tr')
            ->leftJoin('teachers as te', 'te.id', '=', 'tr.teacher_id')
            ->leftJoin('students as st', 'st.id', '=', 'tr.student_id')
            ->leftJoin('crm_leads as cl', 'cl.id', '=', 'tr.lead_id')
            ->where('tr.academy_id', $academyId)
            ->whereNull('tr.deleted_at')
            ->where('tr.scheduled_at_utc', '>=', $from)
            ->where('tr.scheduled_at_utc', '<', $to)
            ->orderBy('tr.scheduled_at_utc')->orderBy('tr.id')
            ->get([
                'tr.scheduled_at_utc', 'tr.duration_minutes', 'tr.status', 'te.full_name as teacher',
                DB::raw('coalesce(st.full_name, cl.full_name, tr.lead_name) as student'),
            ]);
    }

    /**
     * @param  array<string, string>  $labels
     */
    private function line(object $row, string $tz, array $labels, ?CarbonImmutable $now = null): string
    {
        $label = $labels[(string) $row->status] ?? (string) $row->status;
        // A lesson with no outcome yet is not late until it is over.
        if ($now !== null && $row->status === 'SCHEDULED') {
            $start = CarbonImmutable::parse($row->scheduled_at_utc);
            $label = match (true) {
                $start->greaterThan($now) => 'لم تبدأ',
                $this->endOf($row)->greaterThan($now) => 'جارية الآن',
                default => 'انتهت ولم تُسجَّل',
            };
        }

        return $this->time($row, $tz).' - '.$this->name($row->student).' - '.$this->name($row->teacher).' - '.$label;
    }

    /**
     * A calendar line: when, who, with whom — and the outcome only once there is one.
     *
     * @param  array<string, string>  $labels
     */
    private function calendarLine(object $row, string $tz, array $labels): string
    {
        $line = $this->time($row, $tz).' - '.$this->name($row->student).' - '.$this->name($row->teacher);

        return $row->status === 'SCHEDULED' ? $line : $line.' ('.($labels[(string) $row->status] ?? (string) $row->status).')';
    }

    /**
     * @param  list<string>  $lines
     * @return list<string>
     */
    private function pages(string $title, array $lines, ?string $under = null): array
    {
        $chunks = array_chunk($lines, self::LINES_PER_MESSAGE);
        $left = 0;
        if (count($chunks) > self::MAX_MESSAGES) {
            $left = count($lines) - self::MAX_MESSAGES * self::LINES_PER_MESSAGE;
            $chunks = array_slice($chunks, 0, self::MAX_MESSAGES);
        }

        $messages = [];
        foreach ($chunks as $i => $chunk) {
            $head = count($chunks) > 1 ? $title.' ['.($i + 1).'/'.count($chunks).']' : $title;
            $messages[] = $head.($under !== null && $i === 0 ? "\n".$under."\n" : '')."\n".implode("\n", $chunk);
        }
        if ($left > 0) {
            $messages[count($messages) - 1] .= "\n".'... و'.$left.' حصة أخرى، تجدها في صفحة الحضور.';
        }

        return $messages;
    }

    /** @return array{0: string, 1: string} the academy's day as UTC bounds */
    private function day(CarbonImmutable $now, string $tz): array
    {
        $start = $now->setTimezone($tz)->startOfDay();

        return [$start->utc()->format('Y-m-d H:i:sP'), $start->addDay()->utc()->format('Y-m-d H:i:sP')];
    }

    private function endOf(object $row): CarbonImmutable
    {
        return CarbonImmutable::parse($row->scheduled_at_utc)->addMinutes((int) $row->duration_minutes);
    }

    private function time(object $row, string $tz): string
    {
        return CarbonImmutable::parse($row->scheduled_at_utc)->setTimezone($tz)->format('H:i');
    }

    private function dayLabel(CarbonImmutable $now, string $tz): string
    {
        return $now->setTimezone($tz)->locale('ar')->isoFormat('dddd D MMMM');
    }

    private function name(mixed $value): string
    {
        $name = trim((string) ($value ?? ''));

        return $name !== '' ? $name : '—';
    }

    private function timezone(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
    }
}
