<?php

declare(strict_types=1);

namespace App\Support\Lms;

/**
 * The three clocks of a video transcode, kept in the one order that is safe (docs/lms/14 R5):
 *
 *     ffmpeg's own limit  <  the queued job's limit  <  the queue's hand-out-again window
 *
 * ffmpeg must give up before the worker kills the job, so a slow file ends as a FAILED asset with a
 * reason and not as a dead worker. The job must be dead before the queue offers it to someone else,
 * or a transcode that is merely long gets a second worker on the same video. Read by BOTH
 * config/lms.php and config/queue.php from the same three variables, so the two files cannot drift,
 * and clamped here so that no single edited value can cross another.
 *
 * Pure on purpose: config files load before the container is usable.
 */
final class TranscodeClock
{
    /** How long ffmpeg may run on one video (seconds). */
    public const FFMPEG_DEFAULT = 7200;

    /** Added to ffmpeg's limit for the job: fetching the source and storing the ladder around it. */
    public const JOB_MARGIN = 1800;

    /** Added to the job's limit before the queue may hand the job out again. */
    public const RETRY_MARGIN = 600;

    /** The least gap ever allowed between two neighbouring clocks, whatever was configured. */
    public const MIN_MARGIN = 300;

    /**
     * @param  mixed  $ffmpeg  LMS_TRANSCODE_TIMEOUT
     * @param  mixed  $job  LMS_TRANSCODE_JOB_TIMEOUT
     * @param  mixed  $retryAfter  LMS_TRANSCODE_RETRY_AFTER
     * @return array{ffmpeg: int, job: int, retry_after: int}
     */
    public static function resolve(mixed $ffmpeg, mixed $job, mixed $retryAfter): array
    {
        $ffmpegSeconds = self::positive($ffmpeg) ?? self::FFMPEG_DEFAULT;

        $jobSeconds = max(
            self::positive($job) ?? $ffmpegSeconds + self::JOB_MARGIN,
            $ffmpegSeconds + self::MIN_MARGIN,
        );

        $retrySeconds = max(
            self::positive($retryAfter) ?? $jobSeconds + self::RETRY_MARGIN,
            $jobSeconds + self::MIN_MARGIN,
        );

        return ['ffmpeg' => $ffmpegSeconds, 'job' => $jobSeconds, 'retry_after' => $retrySeconds];
    }

    /** An env value as a positive whole number of seconds, or null when unset / empty / nonsense. */
    private static function positive(mixed $value): ?int
    {
        if ($value === null || $value === '' || ! is_numeric($value)) {
            return null;
        }
        $seconds = (int) $value;

        return $seconds > 0 ? $seconds : null;
    }
}
