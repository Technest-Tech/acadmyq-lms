<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Certificates;
use App\Support\Audit;
use App\Support\Lms\CertificateSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * What the certificates of the trainer's courses look like and who gets one
 * ({@see CertificateSettings}): one choice for the site, and a course that differs from it.
 *
 * `course.manage`, like the courses themselves: `certificate.manage` is the management system's and is
 * not in a course platform's plan.
 */
final class CertificateSettingsController extends Controller
{
    use InteractsWithLms;

    /** What a course does about its certificate: the site's, one of its own, or none. */
    private const MODES = ['SITE', 'OWN', 'OFF'];

    /** GET /api/courses/certificate-settings */
    public function show(): JsonResponse
    {
        Gate::authorize('course.manage');

        return $this->answer($this->currentAcademyId());
    }

    /** PUT /api/courses/certificate-settings: the site's. Only what is sent changes. */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $change = $this->validated($request, $academyId);

        $before = CertificateSettings::site($academyId);
        CertificateSettings::save($academyId, null, $this->changed($before, $change));
        $this->log($academyId, 'academy', $academyId, $before, CertificateSettings::site($academyId));

        return $this->answer($academyId);
    }

    /**
     * PUT /api/courses/certificate-settings/{course} {mode, ...}
     *
     * A course that starts to differ starts from what the site prints now, and is its own from then on.
     */
    public function updateCourse(Request $request, string $course): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $courseId = (string) $this->findCourse($course)->id;
        $mode = $request->validate(['mode' => ['required', Rule::in(self::MODES)]])['mode'];

        $own = CertificateSettings::ownOf($academyId, $courseId);
        if ($mode === 'SITE') {
            CertificateSettings::forget($academyId, $courseId);
        } else {
            $change = $this->validated($request, $academyId);
            CertificateSettings::save($academyId, $courseId, $this->changed(
                $own ?? CertificateSettings::site($academyId),
                ['enabled' => $mode === 'OWN'] + $change,
            ));
        }
        $this->log($academyId, 'course', $courseId, $own, CertificateSettings::ownOf($academyId, $courseId));

        return $this->answer($academyId);
    }

    /** @return array<string,mixed> */
    private function validated(Request $request, string $academyId): array
    {
        $rules = [
            'enabled' => ['sometimes', 'boolean'],
            'design' => ['sometimes', 'integer', Rule::in(CertificateSettings::DESIGNS)],
            'color' => ['sometimes', 'nullable', 'string', 'regex:/^#[0-9a-fA-F]{6}$/'],
            'show_logo' => ['sometimes', 'boolean'],
            'min_quiz_average' => ['sometimes', 'nullable', 'integer', 'between:1,100'],
            'logo_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'signature_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'signature2_asset_id' => ['sometimes', 'nullable', 'uuid'],
            'text' => ['sometimes', 'array'],
        ];
        foreach (CertificateSettings::TEXT as $field => $max) {
            $rules["text.{$field}"] = ['sometimes', 'array'];
            $rules["text.{$field}.ar"] = ['sometimes', 'nullable', 'string', "max:{$max}"];
            $rules["text.{$field}.en"] = ['sometimes', 'nullable', 'string', "max:{$max}"];
        }
        $data = $request->validate($rules);

        foreach (['logo_asset_id', 'signature_asset_id', 'signature2_asset_id'] as $field) {
            $id = $data[$field] ?? null;
            $usable = $id === null || DB::table('media_assets')->where('academy_id', $academyId)->where('id', $id)
                ->where('status', 'READY')->where('kind', 'IMAGE')->exists();
            if (! $usable) {
                throw ValidationException::withMessages([$field => ['That picture cannot be shown here. Please upload it again.']]);
            }
        }

        return $data;
    }

    /** @param  array<string,mixed>  $change */
    private function changed(object $row, array $change): object
    {
        $next = (array) $row;
        $text = is_array($next['text']) ? $next['text'] : (json_decode((string) $next['text'], true) ?: []);
        foreach ($change['text'] ?? [] as $field => $languages) {
            foreach ($languages as $lang => $words) {
                $text[$field][$lang] = trim((string) $words);
            }
        }
        if (array_key_exists('color', $change)) {
            $change['color'] = $change['color'] === null ? null : strtolower((string) $change['color']);
        }

        return (object) (['text' => $text] + $change + $next);
    }

    private function log(string $academyId, string $entity, string $entityId, ?object $before, ?object $after): void
    {
        $facts = fn (?object $row): ?array => $row === null ? null : [
            'enabled' => (bool) $row->enabled, 'design' => (int) $row->design, 'color' => $row->color, 'show_logo' => (bool) $row->show_logo,
            'min_quiz_average' => $row->min_quiz_average, 'logo_asset_id' => $row->logo_asset_id,
            'signature_asset_id' => $row->signature_asset_id, 'signature2_asset_id' => $row->signature2_asset_id,
            'text' => is_array($row->text) ? $row->text : json_decode((string) $row->text, true),
        ];
        if ($facts($before) !== $facts($after)) {
            Audit::log('course.certificate_settings', $entity, $entityId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: $facts($after), before: $facts($before));
        }
    }

    /** The site's choice, every course with what it does about its own, and what stands in for an empty field. */
    private function answer(string $academyId): JsonResponse
    {
        $own = CertificateSettings::ownOfAll($academyId);

        return response()->json([
            'site' => CertificateSettings::present(CertificateSettings::site($academyId)),
            'courses' => DB::table('courses')->where('academy_id', $academyId)->whereNull('deleted_at')
                ->orderBy('title')->orderBy('id')
                ->get(['id', 'title', 'status'])
                ->map(function (object $course) use ($own): array {
                    $row = $own->get((string) $course->id);

                    return [
                        'id' => (string) $course->id,
                        'title' => (string) $course->title,
                        'status' => (string) $course->status,
                        'mode' => $row === null ? 'SITE' : ($row->enabled ? 'OWN' : 'OFF'),
                        'settings' => $row === null ? null : CertificateSettings::present($row),
                    ];
                }),
            // The number of a certificate nobody has: the preview's QR code leads to the real page.
            'defaults' => CertificateSettings::ready($academyId) + ['verify_url' => Certificates::verifyUrl($academyId, 'C-XXXX-XXXX-XXXX')],
            'designs' => CertificateSettings::DESIGNS,
        ]);
    }
}
