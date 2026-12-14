<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\Substitutes;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * What the substitutes earned over a stretch of days — the payroll page's "Substitutes" tab and the
 * weekly WhatsApp statement (أنا مسلم, support request #2: every Saturday 10:00, Saturday → Friday,
 * backup hours and leave-cover hours apart, each kind's total and the grand total).
 *
 * A lesson counts once it pays: it carries a payout line and is no longer SCHEDULED. Its money is
 * that line (what payroll actually accrued, at the kind's rate when one is set), so this page and
 * the salary statement can never disagree. A substitute lesson still waiting to be marked is listed
 * as pending, never priced.
 */
final class SubstituteStatements
{
    /** The Saturday → Friday week holding `$day` (a local date). */
    public static function weekOf(CarbonImmutable $day): array
    {
        // Carbon: Saturday = 6. Days back to the week's Saturday.
        $back = ($day->dayOfWeek + 1) % 7;
        $from = $day->subDays($back)->startOfDay();

        return [$from->format('Y-m-d'), $from->addDays(6)->format('Y-m-d')];
    }

    /**
     * @return array{from: string, to: string, teachers: list<array<string,mixed>>, lessons: list<array<string,mixed>>}
     */
    public function report(string $academyId, string $from, string $to): array
    {
        $tz = (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?: 'UTC');
        $startUtc = CarbonImmutable::parse($from, $tz)->startOfDay()->utc();
        $endUtc = CarbonImmutable::parse($to, $tz)->addDay()->startOfDay()->utc();

        $rows = DB::table('sessions as se')
            ->join('teachers as te', 'te.id', '=', 'se.teacher_id')
            ->leftJoin('teachers as ot', 'ot.id', '=', 'se.original_teacher_id')
            ->leftJoin('students as st', 'st.id', '=', 'se.student_id')
            ->where('se.academy_id', $academyId)
            ->whereNotNull('se.original_teacher_id')
            ->whereNull('se.hidden_at')
            ->where('se.scheduled_at_utc', '>=', $startUtc->toIso8601String())
            ->where('se.scheduled_at_utc', '<', $endUtc->toIso8601String())
            ->orderBy('se.scheduled_at_utc')
            ->orderBy('se.id')
            ->get([
                'se.id', 'se.scheduled_at_utc', 'se.duration_minutes', 'se.status', 'se.substitute_kind',
                'se.substitute_rate_minor', 'se.teacher_pay_share_bp',
                'se.teacher_id', 'te.full_name as teacher_name', 'te.currency', 'te.phone as teacher_phone',
                // Where the office sends their pay (InstaPay / wallet + the address or number).
                'te.payout_method', 'te.payout_handle',
                'se.original_teacher_id', 'ot.full_name as original_teacher_name',
                'st.full_name as student_name',
                // The lesson's pay as payroll holds it: its latest line (a lesson undone on a sealed
                // statement and marked again lives on the later one).
                DB::raw('(select li.amount_minor from payout_line_items li where li.session_id = se.id order by li.created_at desc limit 1) as pay_minor'),
                // Paid by hand already, so off the month's salary ({@see Payroll::markSubstitutePaid}).
                DB::raw("exists (select 1 from payout_adjustments pa where pa.session_id = se.id and pa.source = 'SUBSTITUTE_PAID') as paid_outside"),
            ]);

        $teachers = [];
        $lessons = [];
        foreach ($rows as $r) {
            $counted = $r->pay_minor !== null && $r->status !== 'SCHEDULED' && $r->status !== 'RESCHEDULED';
            $kind = (string) $r->substitute_kind === Substitutes::LEAVE ? 'leave' : 'backup';
            $minutes = (int) $r->duration_minutes;
            $id = (string) $r->teacher_id;

            $teachers[$id] ??= [
                'teacher_id' => $id,
                'teacher_name' => (string) $r->teacher_name,
                'teacher_phone' => $r->teacher_phone,
                'currency' => (string) $r->currency,
                'payout_method' => $r->payout_method,
                'payout_handle' => $r->payout_handle,
                'backup' => ['lessons' => 0, 'minutes' => 0, 'amount_minor' => 0],
                'leave' => ['lessons' => 0, 'minutes' => 0, 'amount_minor' => 0],
                // The hourly prices each kind was paid at this week (more than one when they differ).
                'rates' => ['backup' => [], 'leave' => []],
                'total_minor' => 0,
                'paid_minor' => 0,
                'pending' => 0,
            ];

            $ownRate = $r->substitute_rate_minor !== null ? (int) $r->substitute_rate_minor : null;
            // A lesson paid at a share (a cancellation at half pay) says nothing about the hourly price.
            $hourly = $counted && $r->teacher_pay_share_bp === null ? ($ownRate ?? self::hourlyOf((int) $r->pay_minor, $minutes)) : null;

            if ($counted) {
                if ($hourly !== null && ! in_array($hourly, $teachers[$id]['rates'][$kind], true)) {
                    $teachers[$id]['rates'][$kind][] = $hourly;
                    sort($teachers[$id]['rates'][$kind]);
                }
                $teachers[$id][$kind]['lessons']++;
                $teachers[$id][$kind]['minutes'] += $minutes;
                $teachers[$id][$kind]['amount_minor'] += (int) $r->pay_minor;
                $teachers[$id]['total_minor'] += (int) $r->pay_minor;
                if ((bool) $r->paid_outside) {
                    $teachers[$id]['paid_minor'] += (int) $r->pay_minor;
                }
            } elseif ($r->status === 'SCHEDULED') {
                $teachers[$id]['pending']++;
            }

            $lessons[] = [
                'id' => (string) $r->id,
                'scheduled_at_utc' => CarbonImmutable::parse($r->scheduled_at_utc)->utc()->toIso8601String(),
                'duration_minutes' => $minutes,
                'status' => (string) $r->status,
                'substitute_kind' => (string) $r->substitute_kind,
                'teacher_id' => $id,
                'teacher_name' => (string) $r->teacher_name,
                'original_teacher_name' => $r->original_teacher_name,
                'student_name' => $r->student_name,
                'currency' => (string) $r->currency,
                'pay_minor' => $counted ? (int) $r->pay_minor : null,
                // The price typed for this one lesson (null = by the kind's rate or the teacher's own),
                // and the hourly price it was actually paid at.
                'rate_minor' => $ownRate,
                'hourly_minor' => $hourly,
                'paid_outside' => (bool) $r->paid_outside,
            ];
        }

        $list = array_values($teachers);
        usort($list, fn (array $a, array $b): int => [$b['total_minor'], $a['teacher_name']] <=> [$a['total_minor'], $b['teacher_name']]);

        return ['from' => $from, 'to' => $to, 'teachers' => $list, 'lessons' => $lessons];
    }

    /** One substitute's week, written the way an office would send it by hand. */
    public function message(array $teacher, string $from, string $to, string $academyName): string
    {
        $currency = (string) $teacher['currency'];
        $out = [];
        $out[] = 'السلام عليكم ورحمة الله '.trim((string) $teacher['teacher_name']);
        $out[] = 'كشف حصص البديل من السبت '.$this->day($from).' إلى الجمعة '.$this->day($to);
        $out[] = '';
        foreach (['backup' => 'احتياطي', 'leave' => 'تغطية إجازة'] as $key => $label) {
            $k = $teacher[$key];
            if ($k['lessons'] === 0) {
                continue;
            }
            $line = '• '.$label.': '.$k['lessons'].' حصة — '.$this->hours((int) $k['minutes']).' — '.AccountReminders::money((int) $k['amount_minor'], $currency);
            $rates = array_map(fn (int $rate): string => AccountReminders::money($rate, $currency), $teacher['rates'][$key] ?? []);
            if ($rates !== []) {
                $line .= ' (سعر الساعة '.implode(' / ', $rates).')';
            }
            $out[] = $line;
        }
        $out[] = '*الإجمالي المستحق: '.AccountReminders::money((int) $teacher['total_minor'], $currency).'*';
        $handle = trim((string) ($teacher['payout_handle'] ?? ''));
        if ($handle !== '') {
            $out[] = 'التحويل على: '.(($teacher['payout_method'] ?? null) === 'INSTAPAY' ? 'إنستاباي' : 'محفظة إلكترونية').' — '.$handle;
        }
        if (trim($academyName) !== '') {
            $out[] = '';
            $out[] = trim($academyName);
        }

        return implode("\n", $out);
    }

    /**
     * The hourly price a lesson was paid at, worked back from its line. A line is rounded to the
     * minor unit, so the way back lands a hair off a round price (46.67 for 40 minutes at 70): the
     * whole unit is taken when the line allows it.
     */
    private static function hourlyOf(int $payMinor, int $minutes): ?int
    {
        if ($minutes <= 0) {
            return null;
        }
        $exact = $payMinor * 60 / $minutes;
        $whole = (int) (round($exact / 100) * 100);

        return abs($exact - $whole) <= 60 / $minutes ? $whole : (int) round($exact);
    }

    private function day(string $date): string
    {
        return CarbonImmutable::parse($date)->format('j/n');
    }

    private function hours(int $minutes): string
    {
        $h = $minutes / 60;
        $text = rtrim(rtrim(number_format($h, 2, '.', ''), '0'), '.');

        return $text.' ساعة';
    }
}
