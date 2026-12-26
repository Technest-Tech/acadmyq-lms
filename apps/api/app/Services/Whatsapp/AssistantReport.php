<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\TimetablePlan;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;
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
    /** Lessons per message, and how many messages one answer may take. */
    private const ITEMS_PER_MESSAGE = 20;

    private const MAX_MESSAGES = 6;

    private const RULE = '━━━━━━━━━━━━━━';

    private const COMPACT_RULE = '------------------------';

    /** The short layout goes out as one message until it is longer than this. */
    private const COMPACT_MAX_CHARS = 6000;

    /** A timetable hour of a by-hand academy ({@see TimetablePlan}): on the calendar, never a lesson row. */
    private const PLAN = 'PLAN';

    /** Status → [emoji, words]. */
    private const SESSION_LABELS = [
        'SCHEDULED' => ['⏳', 'لم تُسجَّل'],
        'ATTENDED' => ['✅', 'حضر'],
        'FREE' => ['🎁', 'حضر (مجانية)'],
        'ABSENT_UNEXCUSED' => ['❌', 'غياب بدون عذر'],
        'ABSENT_EXCUSED' => ['❌', 'غياب بعذر'],
        'CANCELLED_BY_TEACHER' => ['🚫', 'ملغاة من المعلم'],
        'CANCELLED_BY_STUDENT' => ['🚫', 'ملغاة من الطالب'],
        'RESCHEDULED' => ['🔁', 'مؤجلة'],
    ];

    private const TRIAL_LABELS = [
        'SCHEDULED' => ['⏳', 'لم تُسجَّل'],
        'COMPLETED' => ['✅', 'تمت'],
        'CONVERTED' => ['🎉', 'تمت واشترك'],
        'NO_SHOW' => ['❌', 'لم يحضر'],
        'CANCELLED' => ['🚫', 'ملغاة'],
    ];

    /** The list of what can be asked, sent on "قائمة" and when the group is made. */
    public function menu(): string
    {
        return implode("\n", [
            '🤖 *مساعد الأكاديمية*',
            self::RULE,
            'اكتب رقم الطلب أو اسمه:',
            '',
            '1️⃣ جدول حصص اليوم',
            '2️⃣ حصص التجريبي اليوم',
            '3️⃣ حالة كل حصة اليوم',
            '4️⃣ حصص انتهت ولم تُسجَّل',
            '0️⃣ هذه القائمة',
        ]);
    }

    /**
     * The day's calendar, for whoever arranges it: every lesson as time, student and teacher (with
     * its outcome once it has one) under one line of totals, then the trials the same way. Without
     * `$withStatus` it is the bare calendar: no outcomes and no totals.
     *
     * @return list<string>
     */
    public function summary(string $academyId, CarbonImmutable $now, bool $lessons = true, bool $trials = true, bool $withStatus = true, bool $compact = false): array
    {
        $tz = $this->timezone($academyId);
        $messages = [];

        if ($lessons && $compact) {
            array_push($messages, ...$this->compact($this->lessons($academyId, $now, $tz), $tz));
        } elseif ($lessons) {
            $rows = $this->lessons($academyId, $now, $tz);
            $by = $rows->countBy('status');
            $n = fn (string ...$statuses): int => (int) collect($statuses)->sum(fn (string $s) => $by[$s] ?? 0);
            $totals = '✅ حضر '.$n('ATTENDED', 'FREE').'  ❌ غياب '.$n('ABSENT_UNEXCUSED', 'ABSENT_EXCUSED')
                .'  🚫 ملغاة '.$n('CANCELLED_BY_TEACHER', 'CANCELLED_BY_STUDENT').'  🔁 مؤجلة '.$n('RESCHEDULED').'  ⏳ لم تُسجَّل '.$n('SCHEDULED');
            array_push($messages, ...$this->pages(
                '📅 *جدول حصص اليوم*', $this->dayLabel($now, $tz), $rows->count(), 'حصة',
                $rows->map(fn (object $r): string => $this->entry($r, $tz, ! $withStatus || $r->status === 'SCHEDULED' ? null : self::SESSION_LABELS[(string) $r->status] ?? null))->all(),
                'لا توجد حصص اليوم.', $rows->isEmpty() || ! $withStatus || $rows->contains('status', self::PLAN) ? null : $totals,
            ));
        }

        if ($trials) {
            array_push($messages, ...$this->trialsToday($academyId, $now, $withStatus));
        }

        return $messages;
    }

    /**
     * The short layout: one block per hour — "(7:00)", then "[teacher],student" for each lesson of
     * that hour — and a rule under it. No outcomes, no totals; a long day is cut between hours.
     *
     * @param  Collection<int, object>  $rows
     * @return list<string>
     */
    private function compact(Collection $rows, string $tz): array
    {
        if ($rows->isEmpty()) {
            return ['لا توجد حصص اليوم.'];
        }

        $blocks = $rows
            ->groupBy(fn (object $r): int => CarbonImmutable::parse($r->scheduled_at_utc)->getTimestamp())
            ->sortKeys()
            ->map(fn (Collection $hour): string => '('.CarbonImmutable::parse($hour->first()->scheduled_at_utc)->setTimezone($tz)->format('g:i').")\n"
                .$hour->map(fn (object $r): string => '['.$this->name($r->teacher).'],'.$this->name($r->student))->implode("\n")
                ."\n".self::COMPACT_RULE)
            ->values();

        $messages = [];
        $current = '';
        foreach ($blocks as $block) {
            if ($current !== '' && mb_strlen($current) + mb_strlen($block) > self::COMPACT_MAX_CHARS) {
                $messages[] = $current;
                $current = '';
            }
            $current .= ($current === '' ? '' : "\n").$block;
        }
        $messages[] = $current;

        return $messages;
    }

    /**
     * Today's trials, one entry each.
     *
     * @return list<string>
     */
    public function trialsToday(string $academyId, CarbonImmutable $now, bool $withStatus = true): array
    {
        $tz = $this->timezone($academyId);
        $rows = $this->trials($academyId, $now, $tz);

        return $this->pages(
            '🎯 *حصص التجريبي اليوم*', $this->dayLabel($now, $tz), $rows->count(), 'حصة',
            $rows->map(fn (object $r): string => $this->entry($r, $tz, ! $withStatus || $r->status === 'SCHEDULED' ? null : self::TRIAL_LABELS[(string) $r->status] ?? null))->all(),
            'لا توجد حصص تجريبية اليوم.',
        );
    }

    /**
     * Every lesson of the day with where it stands right now.
     *
     * @return list<string>
     */
    public function lessonStatuses(string $academyId, CarbonImmutable $now): array
    {
        $tz = $this->timezone($academyId);
        $rows = $this->lessons($academyId, $now, $tz);

        return $this->pages(
            '📊 *حالة حصص اليوم*', $this->dayLabel($now, $tz), $rows->count(), 'حصة',
            $rows->map(fn (object $r): string => $this->entry($r, $tz, $this->standing($r, $now)))->all(),
            'لا توجد حصص اليوم.',
        );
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

        return $this->pages(
            '⚠️ *حصص انتهت ولم تُسجَّل*', $this->dayLabel($now, $tz), $rows->count(), 'حصة',
            $rows->map(fn (object $r): string => $this->entry($r, $tz, null))->all(),
            '✅ كل الحصص التي انتهت مسجَّلة.',
        );
    }

    /**
     * The day in numbers, for a report that says more than lessons ({@see DeskDaily}): how many
     * lessons and trials ended each way, and the ones that are over with no outcome yet.
     *
     * @return array{lessons: array<string, int>, trials: array<string, int>, unmarked: list<string>}
     */
    public function counts(string $academyId, CarbonImmutable $now): array
    {
        $tz = $this->timezone($academyId);
        $lessons = $this->lessons($academyId, $now, $tz);

        return [
            'lessons' => $lessons->countBy('status')->all(),
            'trials' => $this->trials($academyId, $now, $tz)->countBy('status')->all(),
            'unmarked' => $lessons->filter(fn (object $r): bool => $r->status === 'SCHEDULED' && $this->endOf($r)->lessThanOrEqualTo($now))
                ->map(fn (object $r): string => $this->time($r, $tz).' · '.$this->name($r->student).' مع '.$this->name($r->teacher))->values()->all(),
        ];
    }

    /** @return Collection<int, object> */
    private function lessons(string $academyId, CarbonImmutable $now, string $tz): Collection
    {
        [$from, $to] = $this->day($now, $tz);

        $rows = DB::table('sessions as se')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->leftJoin('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->where('se.academy_id', $academyId)
            ->whereNull('se.hidden_at')
            ->where('se.scheduled_at_utc', '>=', $from)
            ->where('se.scheduled_at_utc', '<', $to)
            ->orderBy('se.scheduled_at_utc')->orderBy('se.id')
            ->get(['se.scheduled_at_utc', 'se.duration_minutes', 'se.status', 'st.full_name as student', 'te.full_name as teacher']);

        // An academy that types its lessons by hand has no generated ones: its day is what the
        // timetables say, as on its calendar. Those hours ride along as `PLAN` — information, with
        // no outcome to wait for — beside whatever was really typed (which already hides its hour).
        if (! TimetablePlan::enabledFor($academyId)) {
            return $rows;
        }
        $plan = (new TimetablePlan)->between($academyId, Carbon::parse($from), Carbon::parse($to)->subSecond());

        return $rows
            ->concat(array_map(fn (array $o): object => (object) [
                'scheduled_at_utc' => $o['scheduled_at_utc']->format('Y-m-d H:i:sP'),
                'duration_minutes' => $o['duration_minutes'],
                'status' => self::PLAN,
                'student' => $o['student_name'],
                'teacher' => $o['teacher_name'],
            ], $plan))
            ->sortBy(fn (object $r): int => CarbonImmutable::parse($r->scheduled_at_utc)->getTimestamp())
            ->values();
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
     * One lesson: its time and where it stands on the first line, who and with whom on the second.
     *
     * @param  array{0: string, 1: string}|null  $state
     */
    private function entry(object $row, string $tz, ?array $state): string
    {
        return '⏰ *'.$this->time($row, $tz).'*'.($state !== null ? '  '.$state[0].' '.$state[1] : '')."\n"
            .'👤 '.$this->name($row->student).'   🎓 '.$this->name($row->teacher);
    }

    /**
     * Where a lesson stands at this moment: its outcome, or — with none yet — whether it is still
     * to come, running, or over and waiting to be marked.
     *
     * @return array{0: string, 1: string}
     */
    private function standing(object $row, CarbonImmutable $now): array
    {
        if ($row->status === self::PLAN) {
            return ['🗓', 'من الجدول'];
        }
        if ($row->status !== 'SCHEDULED') {
            return self::SESSION_LABELS[(string) $row->status] ?? ['▫️', (string) $row->status];
        }

        return match (true) {
            CarbonImmutable::parse($row->scheduled_at_utc)->greaterThan($now) => ['⏳', 'لم تبدأ'],
            $this->endOf($row)->greaterThan($now) => ['🟢', 'جارية الآن'],
            default => ['⚠️', 'انتهت ولم تُسجَّل'],
        };
    }

    /**
     * The message(s) of one list: a headed card, cut into several when the day is long.
     *
     * @param  list<string>  $entries
     * @return list<string>
     */
    private function pages(string $title, string $day, int $count, string $unit, array $entries, string $empty, ?string $totals = null): array
    {
        $head = fn (string $page): string => $title.$page."\n".'🗓 '.$day.'  •  '.$count.' '.$unit."\n".self::RULE;
        if ($entries === []) {
            return [$head('')."\n".$empty];
        }

        $chunks = array_chunk($entries, self::ITEMS_PER_MESSAGE);
        $left = 0;
        if (count($chunks) > self::MAX_MESSAGES) {
            $left = count($entries) - self::MAX_MESSAGES * self::ITEMS_PER_MESSAGE;
            $chunks = array_slice($chunks, 0, self::MAX_MESSAGES);
        }

        $messages = [];
        foreach ($chunks as $i => $chunk) {
            $page = count($chunks) > 1 ? ' ('.($i + 1).'/'.count($chunks).')' : '';
            $messages[] = $head($page)
                .($totals !== null && $i === 0 ? "\n".$totals."\n".self::RULE : '')
                ."\n".implode("\n\n", $chunk);
        }
        if ($left > 0) {
            $messages[count($messages) - 1] .= "\n\n".'➕ و'.$left.' حصة أخرى، تجدها في صفحة الحضور.';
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
        $at = CarbonImmutable::parse($row->scheduled_at_utc)->setTimezone($tz);

        // The 12-hour clock the office speaks in: "5:30 م".
        return $at->format('g:i').' '.($at->hour < 12 ? 'ص' : 'م');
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
