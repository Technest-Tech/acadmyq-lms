<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\LmsMedia;
use App\Support\LmsSiteProfile;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * What the certificate of a course looks like and who gets one, as the trainer chose it
 * (docs/lms/v1 V1-11, step 7).
 *
 * One choice for the whole site, and a course may have its own instead. A site that never chose
 * prints what it always printed: design 2 and the ready words. The words and pictures of one
 * certificate come out of {@see print()}, ready to draw, in both languages.
 */
final class CertificateSettings
{
    /**
     * The designs a course may use, by their permanent number (`certificate-designs.tsx`). The
     * management system's own list is CertificateTemplateController::DESIGNS; 10 to 15 are for
     * courses alone.
     */
    public const DESIGNS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

    public const DEFAULT_DESIGN = 2;

    /** Stands for the course's name in what the trainer writes. */
    public const COURSE = '{course}';

    /** What the trainer may write, in Arabic and in English, and the longest each may be. */
    public const TEXT = [
        'title' => 80,
        'presentation' => 160,
        'body' => 400,
        'signer_name' => 80,
        'signer_title' => 80,
        'signer2_name' => 80,
        'signer2_title' => 80,
    ];

    /** Printed where the trainer wrote nothing. The first signature is the site's by default. */
    public const READY_TEXT = [
        'title' => ['ar' => 'شهادة إتمام', 'en' => 'Certificate of Completion'],
        'presentation' => [
            'ar' => 'تُمنح هذه الشهادة الموثّقة بكل فخر إلى',
            'en' => 'This verified credential is proudly awarded to',
        ],
        'body' => [
            'ar' => 'تقديرًا لإتمام دورة «{course}» بنجاح وإظهار التزام متميّز بالتعلّم.',
            'en' => 'In recognition of successfully completing “{course}” and demonstrating exceptional commitment to learning.',
        ],
        'signer_title' => ['ar' => 'الإدارة الأكاديمية', 'en' => 'Academic Administration'],
    ];

    /** The columns a picture is kept in, and what each is called in an answer. */
    private const PICTURES = [
        'logo' => 'logo_asset_id',
        'signature' => 'signature_asset_id',
        'signature2' => 'signature2_asset_id',
    ];

    /** The whole site's choice, or what a site that never chose prints. */
    public static function site(string $academyId): object
    {
        return self::rows($academyId)->whereNull('course_id')->first() ?? self::untouched();
    }

    /** What applies to one course: its own, or the site's. */
    public static function forCourse(string $academyId, string $courseId): object
    {
        return self::rows($academyId)->where('course_id', $courseId)->first() ?? self::site($academyId);
    }

    /** The course's own choice alone. */
    public static function ownOf(string $academyId, string $courseId): ?object
    {
        return self::rows($academyId)->where('course_id', $courseId)->first();
    }

    /** @return Collection<string, object> the courses that differ from the site, by course id */
    public static function ownOfAll(string $academyId): Collection
    {
        return self::rows($academyId)->whereNotNull('course_id')->get()->keyBy('course_id');
    }

    /** "This course gives a certificate", as a SQL condition over one `courses` row. */
    public static function offeredSql(string $c = 'c'): string
    {
        return "coalesce(
            (select s.enabled from course_certificate_settings s where s.course_id = {$c}.id),
            (select s.enabled from course_certificate_settings s where s.academy_id = {$c}.academy_id and s.course_id is null),
            true)";
    }

    /**
     * Keep a choice. `$row` is what applied before, changed; a null course is the whole site.
     */
    public static function save(string $academyId, ?string $courseId, object $row): void
    {
        $values = [
            'enabled' => (bool) $row->enabled,
            'design' => (int) $row->design,
            'color' => $row->color,
            'show_logo' => (bool) $row->show_logo,
            'min_quiz_average' => $row->min_quiz_average,
            'text' => json_encode((object) self::text($row), JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
            'updated_at' => now(),
        ];
        foreach (self::PICTURES as $column) {
            $values[$column] = $row->{$column};
        }

        // Two saves at once: the second waits here, then updates what the first made.
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["certificate_settings|{$academyId}|{$courseId}"]);
        $kept = self::rows($academyId)
            ->when($courseId === null, fn ($q) => $q->whereNull('course_id'), fn ($q) => $q->where('course_id', $courseId))
            ->update($values);
        if ($kept === 0) {
            DB::table('course_certificate_settings')->insert(
                ['id' => (string) Str::uuid(), 'academy_id' => $academyId, 'course_id' => $courseId] + $values,
            );
        }
    }

    /** The course goes back to what the site prints. */
    public static function forget(string $academyId, string $courseId): void
    {
        self::rows($academyId)->where('course_id', $courseId)->delete();
    }

    /**
     * A choice as the studio's screen reads it: what was written, not what stands in for it.
     *
     * @return array<string,mixed>
     */
    public static function present(object $row): array
    {
        $text = self::text($row);

        return [
            'enabled' => (bool) $row->enabled,
            'design' => (int) $row->design,
            'color' => $row->color,
            'show_logo' => (bool) $row->show_logo,
            'min_quiz_average' => $row->min_quiz_average === null ? null : (int) $row->min_quiz_average,
            'text' => collect(self::TEXT)->map(fn (int $max, string $field): array => [
                'ar' => $text[$field]['ar'] ?? '',
                'en' => $text[$field]['en'] ?? '',
            ])->all(),
        ] + array_map(fn (string $column): ?array => self::picture($row->{$column}), self::PICTURES);
    }

    /**
     * What stands in for whatever the trainer leaves empty.
     *
     * @return array{name: string, color: string, logo_url: ?string, text: array<string, array{ar: string, en: string}>}
     */
    public static function ready(string $academyId): array
    {
        $brand = self::brand($academyId);

        return $brand + ['text' => self::READY_TEXT + ['signer_name' => ['ar' => $brand['name'], 'en' => $brand['name']]]];
    }

    /**
     * One certificate's words, colour and pictures, ready to draw. The field names are the drawing's
     * own (`CertificateContent`).
     *
     * A title or a sentence left empty in a language is the ready one in that language. A name or a
     * position written in one language only is printed as it is in both: it is the same person.
     *
     * @return array{design: int, content: array<string,mixed>, logo_url: ?string, logo_asset_id: ?string, signature_asset_id: ?string, signature2_asset_id: ?string}
     */
    public static function print(string $academyId, object $row, string $courseTitle): array
    {
        $ready = self::ready($academyId);
        $text = self::text($row);
        $written = fn (string $field, string $lang): string => trim($text[$field][$lang] ?? '');
        $other = fn (string $lang): string => $lang === 'ar' ? 'en' : 'ar';

        $words = [];
        foreach (['ar', 'en'] as $lang) {
            $sentence = fn (string $field): string => str_replace(self::COURSE, $courseTitle, $written($field, $lang) ?: $ready['text'][$field][$lang]);
            $person = fn (string $field): string => $written($field, $lang) ?: $written($field, $other($lang));
            // The trainer signs themselves: the ready position is the site's, not theirs.
            $signed = $person('signer_name') !== '';
            $side = ucfirst($lang);
            $words += [
                "academyName{$side}" => $ready['name'],
                "title{$side}" => $sentence('title'),
                "presentation{$side}" => $sentence('presentation'),
                "body{$side}" => $sentence('body'),
                "signatoryName{$side}" => $person('signer_name') ?: $ready['name'],
                "signatoryTitle{$side}" => $person('signer_title') ?: ($signed ? '' : $ready['text']['signer_title'][$lang]),
                "signatory2Name{$side}" => $person('signer2_name'),
                "signatory2Title{$side}" => $person('signer2_title'),
            ];
        }

        return [
            'design' => (int) $row->design,
            'content' => $words + ['accentColor' => $row->color ?? $ready['color'], 'showLogo' => (bool) $row->show_logo],
            'logo_url' => $row->show_logo && $row->logo_asset_id === null ? $ready['logo_url'] : null,
            'logo_asset_id' => $row->show_logo ? $row->logo_asset_id : null,
            'signature_asset_id' => $row->signature_asset_id,
            'signature2_asset_id' => $row->signature2_asset_id,
        ];
    }

    /**
     * What {@see print()} made, with links to its pictures: the shape every certificate screen draws.
     *
     * @param  array<string,mixed>  $print
     * @return array{design: int, content: array<string,mixed>, logo_url: ?string, signature_urls: array{?string, ?string}}
     */
    public static function drawn(array $print): array
    {
        return [
            'design' => $print['design'],
            'content' => $print['content'],
            'logo_url' => self::picture($print['logo_asset_id'])['url'] ?? $print['logo_url'],
            'signature_urls' => [
                self::picture($print['signature_asset_id'])['url'] ?? null,
                self::picture($print['signature2_asset_id'])['url'] ?? null,
            ],
        ];
    }

    /** @return array{id: string, url: string}|null */
    private static function picture(?string $assetId): ?array
    {
        $key = $assetId === null ? null : DB::table('media_assets')->where('id', $assetId)->where('status', 'READY')->value('storage_key');

        return $key === null ? null : ['id' => (string) $assetId, 'url' => LmsMedia::objectUrl((string) $key)];
    }

    /** @return array{name: string, color: string, logo_url: ?string} */
    private static function brand(string $academyId): array
    {
        $academy = (array) DB::table('academies')->where('id', $academyId)->first(['name', 'brand_display_name', 'brand_logo_url']);
        $stored = json_decode((string) DB::table('lms_site_profiles')->where('academy_id', $academyId)->value('content'), true);
        $brand = LmsSiteProfile::merge(is_array($stored) ? $stored : [], $academy)['brand'];

        return [
            'name' => trim((string) $brand['name']) ?: (string) ($academy['name'] ?? ''),
            'color' => (string) $brand['color'],
            'logo_url' => trim((string) $brand['logo_url']) ?: null,
        ];
    }

    /** @return array<string, array<string, string>> */
    private static function text(object $row): array
    {
        return is_array($row->text) ? $row->text : (json_decode((string) $row->text, true) ?: []);
    }

    /** What a site that never chose prints. */
    public static function untouched(): object
    {
        return (object) [
            'enabled' => true, 'design' => self::DEFAULT_DESIGN, 'color' => null, 'show_logo' => false,
            'logo_asset_id' => null, 'signature_asset_id' => null, 'signature2_asset_id' => null,
            'min_quiz_average' => null, 'text' => [],
        ];
    }

    private static function rows(string $academyId): Builder
    {
        return DB::table('course_certificate_settings')->where('academy_id', $academyId);
    }
}
