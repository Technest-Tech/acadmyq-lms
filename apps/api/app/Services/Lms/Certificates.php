<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\Lms\CertificateSettings;
use App\Support\LmsSite;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The certificates that were issued (docs/lms/v1 V1-11, step 8).
 *
 * Each keeps a copy of everything printed on it, so a new design, a renamed course or a learner's new
 * name changes nothing on it. Who earns one is {@see CourseCompletion}; what it looks like that day is
 * {@see CertificateSettings}.
 */
final class Certificates
{
    /** The longest name a certificate is corrected to, and the longest reason one is taken back for. */
    public const NAME_LENGTH = 120;

    public const REASON_LENGTH = 300;

    /** The certificate a learner has for a course, revoked or not. */
    public static function find(string $academyId, string $learnerId, string $courseId): ?object
    {
        return self::rows($academyId)->where('cert.learner_id', $learnerId)->where('cert.course_id', $courseId)->first();
    }

    public static function byId(string $academyId, string $id): ?object
    {
        return self::rows($academyId)->where('cert.id', $id)->first();
    }

    /** By the number printed on it, however it was typed. */
    public static function bySerial(string $academyId, string $serial): ?object
    {
        return self::rows($academyId)->where('cert.serial', strtoupper(trim($serial)))->first();
    }

    /**
     * Issue one, as the settings are now. The one that is there already is returned as it is, whichever
     * of two requests made it.
     */
    public static function issue(string $academyId, string $learnerId, string $courseId): ?object
    {
        $learner = DB::table('learners')->where('id', $learnerId)->first(['full_name', 'email']);
        $course = DB::table('courses')->where('id', $courseId)->first(['title', 'slug']);
        if ($learner === null || $course === null) {
            return null;
        }
        $print = CertificateSettings::print($academyId, CertificateSettings::forCourse($academyId, $courseId), (string) $course->title);

        $issued = DB::table('course_certificates')->insertOrIgnore([
            'id' => (string) Str::uuid(),
            'academy_id' => $academyId,
            'learner_id' => $learnerId,
            'course_id' => $courseId,
            'serial' => self::serial(),
            'learner_name' => (string) $learner->full_name,
            'course_title' => (string) $course->title,
            'content' => json_encode($print['content'], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
        ] + $print);
        $certificate = self::find($academyId, $learnerId, $courseId);

        // Told once, by the request that really issued it — not by every later visit to the course.
        if ($issued > 0 && $certificate !== null) {
            app(LmsMail::class)->learner(
                $academyId,
                (string) $learner->email,
                'certificate',
                ['name' => (string) $learner->full_name, 'item' => (string) $course->title],
                ['path' => '/certificate/'.$course->slug, 'facts' => [['serial', (string) $certificate->serial]]],
            );
        }

        return $certificate;
    }

    /**
     * Take one back. It keeps its row, so the learner gets no other by finishing again and it can be
     * given back as it was. False when it was revoked already: the first reason stays.
     */
    public static function revoke(string $academyId, string $id, string $reason): bool
    {
        return DB::table('course_certificates')->where('academy_id', $academyId)->where('id', $id)->whereNull('revoked_at')
            ->update(['revoked_at' => now(), 'revoked_reason' => $reason]) > 0;
    }

    /** Give a revoked one back. False when it stands already. */
    public static function restore(string $academyId, string $id): bool
    {
        return DB::table('course_certificates')->where('academy_id', $academyId)->where('id', $id)->whereNotNull('revoked_at')
            ->update(['revoked_at' => null, 'revoked_reason' => null]) > 0;
    }

    /** Another name on the same number. The learner's account keeps its own. */
    public static function rename(string $academyId, string $id, string $name): void
    {
        DB::table('course_certificates')->where('academy_id', $academyId)->where('id', $id)->update(['learner_name' => $name]);
    }

    /**
     * One certificate, ready to draw: the names and words of the day it was issued.
     *
     * @param  object  $certificate  a row of {@see find()} or {@see bySerial()}
     * @return array<string,mixed>
     */
    public static function drawn(string $academyId, object $certificate): array
    {
        $print = $certificate->content === null
            // Issued before certificates kept a copy: what every one of them printed then.
            ? CertificateSettings::print($academyId, CertificateSettings::untouched(), (string) $certificate->course_title)
            : [
                'design' => (int) $certificate->design,
                'content' => json_decode((string) $certificate->content, true),
                'logo_url' => $certificate->logo_url,
                'logo_asset_id' => $certificate->logo_asset_id,
                'signature_asset_id' => $certificate->signature_asset_id,
                'signature2_asset_id' => $certificate->signature2_asset_id,
            ];

        return self::facts($certificate) + ['verify_url' => self::verifyUrl($academyId, (string) $certificate->serial)] + CertificateSettings::drawn($print);
    }

    /**
     * What is printed on it that identifies it, and nothing about the account behind it. The day is the
     * academy's own, so the paper and the page that checks it agree wherever either is opened.
     *
     * @return array{serial: string, learner_name: string, course_title: string, issued_on: string}
     */
    public static function facts(object $certificate): array
    {
        return [
            'serial' => (string) $certificate->serial,
            'learner_name' => (string) $certificate->learner_name,
            'course_title' => (string) $certificate->course_title,
            'issued_on' => (string) $certificate->issued_on,
        ];
    }

    /** The public page that checks it, on the trainer's own address. Null for a site with none. */
    public static function verifyUrl(string $academyId, string $serial): ?string
    {
        $site = LmsSite::urlFor($academyId);

        return $site !== null && str_starts_with($site, 'http') ? rtrim($site, '/').'/verify/'.$serial : null;
    }

    /**
     * Certificates with the names they show: their own copy, or for one of before the live ones. The
     * learner is `l` and the course `c`, for a caller that narrows it.
     */
    public static function rows(string $academyId): Builder
    {
        return DB::table('course_certificates as cert')
            ->join('learners as l', 'l.id', '=', 'cert.learner_id')
            ->join('courses as c', 'c.id', '=', 'cert.course_id')
            ->join('academies as a', 'a.id', '=', 'cert.academy_id')
            ->where('cert.academy_id', $academyId)
            ->select('cert.*')
            ->selectRaw('coalesce(cert.learner_name, l.full_name) as learner_name')
            ->selectRaw('coalesce(cert.course_title, c.title) as course_title')
            ->selectRaw("to_char(cert.issued_at at time zone coalesce(a.timezone, 'Africa/Cairo'), 'YYYY-MM-DD') as issued_on")
            ->selectRaw("to_char(cert.revoked_at at time zone coalesce(a.timezone, 'Africa/Cairo'), 'YYYY-MM-DD') as revoked_on");
    }

    /** A readable, unambiguous verification code, e.g. C-7KLM-3QPR-9TVX (no 0/O/1/I). */
    private static function serial(): string
    {
        $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $chunks = [];
        for ($c = 0; $c < 3; $c++) {
            $chunk = '';
            for ($i = 0; $i < 4; $i++) {
                $chunk .= $alphabet[random_int(0, strlen($alphabet) - 1)];
            }
            $chunks[] = $chunk;
        }

        return 'C-'.implode('-', $chunks);
    }
}
