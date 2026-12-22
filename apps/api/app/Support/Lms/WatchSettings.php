<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\LmsSite;
use Illuminate\Support\Facades\DB;

/**
 * The trainer's two choices about watching: how many devices one learner stays signed in on, and
 * whether the learner's name is drawn over the video.
 *
 * No row means the owner never chose. A course platform opened since then starts at two devices;
 * clients from before were given a "no limit" row by the migration. Any other client's course site
 * has no screen to change this on, so it has no limit either.
 */
final class WatchSettings
{
    public const DEFAULT_DEVICES = 2;

    public const MOST_DEVICES = 10;

    /** @return array{max_devices: ?int, name_on_video: bool} */
    public static function of(string $academyId): array
    {
        $row = DB::table('lms_watch_settings')->where('academy_id', $academyId)->first(['max_devices', 'name_on_video']);
        if ($row === null) {
            return ['max_devices' => LmsSite::ownsRoot($academyId) ? self::DEFAULT_DEVICES : null, 'name_on_video' => false];
        }

        return [
            'max_devices' => $row->max_devices === null ? null : (int) $row->max_devices,
            'name_on_video' => (bool) $row->name_on_video,
        ];
    }

    /** @param  array{max_devices: ?int, name_on_video: bool}  $settings */
    public static function save(string $academyId, array $settings): void
    {
        DB::table('lms_watch_settings')->upsert(
            [['academy_id' => $academyId, 'updated_at' => now()] + $settings],
            ['academy_id'],
            ['max_devices', 'name_on_video', 'updated_at'],
        );
    }
}
