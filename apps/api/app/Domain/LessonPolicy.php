<?php

declare(strict_types=1);

namespace App\Domain;

use App\Enums\SessionStatus;
use App\Support\Entitlement;
use Illuminate\Support\Facades\DB;

/**
 * Settings → "سياسة الحصص": what an absence or a cancellation costs the student and pays the
 * teacher, written down once by the academy instead of answered lesson by lesson (2026-12-14).
 *
 * Opt-in. An academy that never switched it on records lessons exactly as before: a cancellation
 * charges nobody unless the office says so ({@see SessionClassifier}, {@see StudentCancelCharge}),
 * and absence is not an outcome it can pick.
 *
 * Switched on, the policy answers for four outcomes — an absence with or without an excuse, and a
 * cancellation by the student or by the teacher — and the two absences become outcomes anyone
 * recording attendance may pick. It is applied at the moment a person records the outcome, as the
 * lesson's own stored decision (`bill_override`, `teacher_override`, `teacher_pay_share_bp`), so:
 *   - everything downstream (bills, packages, salaries) reads the lesson as it always did;
 *   - changing the policy never touches a lesson already recorded;
 *   - someone allowed to decide money (session.bill_override) may still answer differently for one
 *     lesson — the policy is the default, not a lock.
 *
 * An attended lesson is not on the list: it always counts in full for both.
 */
final class LessonPolicy
{
    /** The outcomes the policy answers for, in the order the settings card lists them. */
    public const STATUSES = ['ABSENT_UNEXCUSED', 'ABSENT_EXCUSED', 'CANCELLED_BY_STUDENT', 'CANCELLED_BY_TEACHER'];

    /** The two outcomes that exist only for an academy with a policy. */
    public const ABSENCES = ['ABSENT_UNEXCUSED', 'ABSENT_EXCUSED'];

    /** How much of the lesson the teacher is paid: nothing, a quarter, a half, all of it. */
    public const TEACHER_PERCENTS = [0, 25, 50, 100];

    /**
     * What the card opens on: the system's own verdicts, so switching the policy on changes nothing
     * until the academy edits a row.
     */
    private const BASE_RULES = [
        'ABSENT_UNEXCUSED' => ['student' => true, 'teacher' => 0],
        'ABSENT_EXCUSED' => ['student' => false, 'teacher' => 0],
        'CANCELLED_BY_STUDENT' => ['student' => false, 'teacher' => 0],
        'CANCELLED_BY_TEACHER' => ['student' => false, 'teacher' => 0],
    ];

    /**
     * The academy's starting rules. Where a student's cancellation already counts as a lesson taken
     * (`student_cancel_charged`), the card opens on that.
     *
     * @return array<string, array{student: bool, teacher: int}>
     */
    public static function defaults(string $academyId): array
    {
        $rules = self::BASE_RULES;
        if (Entitlement::hasCapability($academyId, StudentCancelCharge::CAPABILITY)) {
            $rules['CANCELLED_BY_STUDENT']['student'] = true;
        }

        return $rules;
    }

    /**
     * What the academy saved, whether or not it is switched on (the settings card shows both).
     *
     * @return array{enabled: bool, rules: array<string, array{student: bool, teacher: int}>}
     */
    public static function stored(string $academyId): array
    {
        // The whole row, not the named column: attendance asks this on every cancellation, and during
        // a deploy the new code runs minutes before its migration — a missing column then reads as
        // "no policy" instead of failing the mark.
        $row = DB::table('academy_settings')->where('academy_id', $academyId)->first();
        $saved = isset($row->lesson_policy) ? json_decode((string) $row->lesson_policy, true) : null;
        $saved = is_array($saved) ? $saved : [];

        return [
            'enabled' => (bool) ($saved['enabled'] ?? false),
            'rules' => self::normalize(is_array($saved['rules'] ?? null) ? $saved['rules'] : [], self::defaults($academyId)),
        ];
    }

    /**
     * The rules in force, or null when the academy has no policy (the old way stands).
     *
     * @return array<string, array{student: bool, teacher: int}>|null
     */
    public static function rules(string $academyId): ?array
    {
        $stored = self::stored($academyId);

        return $stored['enabled'] ? $stored['rules'] : null;
    }

    /**
     * The money decision for an outcome being recorded now, or null when the policy has nothing to
     * say (no policy, or an outcome it does not cover) and the caller keeps its own rule.
     *
     * `$data` is the validated request. An answer in it (`charge_student`, `pay_teacher` +
     * `teacher_pay_percent`) wins when the caller may decide money; each side left unanswered — or
     * sent by someone who may not decide — follows the policy.
     *
     * @param  array<string, mixed>  $data
     * @return array{bill: bool, teacher: bool, shareBp: ?int}|null
     */
    public static function decide(string $academyId, SessionStatus $status, array $data, bool $mayBill): ?array
    {
        $rule = self::rules($academyId)[$status->value] ?? null;
        if ($rule === null) {
            return null;
        }

        $bill = $mayBill && isset($data['charge_student']) ? (bool) $data['charge_student'] : $rule['student'];

        $percent = $rule['teacher'];
        if ($mayBill && isset($data['pay_teacher'])) {
            $percent = (bool) $data['pay_teacher'] ? (int) ($data['teacher_pay_percent'] ?? 100) : 0;
        }

        return ['bill' => $bill, 'teacher' => $percent > 0, 'shareBp' => $percent > 0 ? $percent * 100 : null];
    }

    /**
     * Every covered outcome, each side a value the system knows; anything missing or odd falls back.
     *
     * @param  array<string, mixed>  $rules
     * @param  array<string, array{student: bool, teacher: int}>  $fallback
     * @return array<string, array{student: bool, teacher: int}>
     */
    public static function normalize(array $rules, array $fallback): array
    {
        $clean = [];
        foreach (self::STATUSES as $status) {
            $rule = is_array($rules[$status] ?? null) ? $rules[$status] : [];
            $teacher = (int) ($rule['teacher'] ?? $fallback[$status]['teacher']);
            $clean[$status] = [
                'student' => (bool) ($rule['student'] ?? $fallback[$status]['student']),
                'teacher' => in_array($teacher, self::TEACHER_PERCENTS, true) ? $teacher : $fallback[$status]['teacher'],
            ];
        }

        return $clean;
    }
}
