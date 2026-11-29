<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * A substitute teacher on one private lesson (أنا مسلم, support request #2): who was replaced
 * (`sessions.original_teacher_id`), why (`sessions.substitute_kind`), and what each "why" pays an
 * hour (`academy_settings.substitute_*_rate_minor`, in `substitute_rate_currency`).
 *
 * The lesson's `teacher_id` IS the substitute, so everything that follows the lesson's teacher —
 * the day list, Enter, marking, the report, the payout line — follows them with no change. Only the
 * price differs: a substitute lesson pays the kind's hourly rate when the academy set one, whatever
 * the substitute's own pay type (covering is work on top of a fixed salary too). No rate → their own
 * rate, the same as any lesson of theirs.
 */
final class Substitutes
{
    public const BACKUP = 'BACKUP';

    public const LEAVE = 'LEAVE';

    public const KINDS = [self::BACKUP, self::LEAVE];

    /**
     * The academy's substitute settings. Read whole (`first()`), so a deploy whose code runs before
     * its migration reads the defaults instead of failing.
     *
     * @return array{backup_rate_minor: ?int, leave_rate_minor: ?int, rate_currency: ?string, weekly_whatsapp: bool}
     */
    public static function settings(string $academyId): array
    {
        $row = DB::table('academy_settings')->where('academy_id', $academyId)->first();

        $rate = static fn (string $column): ?int => isset($row->{$column}) && $row->{$column} !== null ? (int) $row->{$column} : null;

        return [
            'backup_rate_minor' => $rate('substitute_backup_rate_minor'),
            'leave_rate_minor' => $rate('substitute_leave_rate_minor'),
            'rate_currency' => isset($row->substitute_rate_currency) && $row->substitute_rate_currency !== null ? (string) $row->substitute_rate_currency : null,
            'weekly_whatsapp' => (bool) ($row->substitute_weekly_whatsapp ?? false),
        ];
    }

    /**
     * The hourly rate a kind pays a teacher paid in `$currency`, or null for "the substitute's own
     * rate": no kind, no rate set, or rates kept in another currency than this teacher's pay.
     */
    public static function hourlyRateMinor(string $academyId, ?string $kind, ?string $currency = null): ?int
    {
        if ($kind === null || ! in_array($kind, self::KINDS, true)) {
            return null;
        }
        $settings = self::settings($academyId);
        if ($currency !== null && $settings['rate_currency'] !== null && strtoupper($currency) !== strtoupper($settings['rate_currency'])) {
            return null;
        }

        return $kind === self::BACKUP ? $settings['backup_rate_minor'] : $settings['leave_rate_minor'];
    }

    /** One lesson's pay at a kind's rate, pro-rated by its length; null when the kind has no rate. */
    public static function lessonPayMinor(string $academyId, ?string $kind, int $durationMinutes, ?string $currency = null): ?int
    {
        $rate = self::hourlyRateMinor($academyId, $kind, $currency);

        return $rate === null ? null : (int) round($rate * $durationMinutes / 60);
    }
}
