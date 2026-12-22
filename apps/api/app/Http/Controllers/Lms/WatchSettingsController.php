<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\LearnerDevices;
use App\Support\Audit;
use App\Support\Lms\WatchSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/** The owner's two choices about watching ({@see WatchSettings}): devices per learner, name on the video. */
final class WatchSettingsController extends Controller
{
    use InteractsWithLms;

    public function __construct(private readonly LearnerDevices $devices) {}

    /** GET /api/courses/watch-settings */
    public function show(): JsonResponse
    {
        Gate::authorize('settings.manage');

        return $this->answer($this->currentAcademyId());
    }

    /**
     * PUT /api/courses/watch-settings {max_devices?, name_on_video?} — either one alone.
     *
     * A lower limit counts for the learners already signed in: each keeps their newest devices.
     */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'max_devices' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:'.WatchSettings::MOST_DEVICES],
            'name_on_video' => ['sometimes', 'boolean'],
        ]);

        $before = WatchSettings::of($academyId);
        $after = [
            'max_devices' => array_key_exists('max_devices', $data) ? ($data['max_devices'] === null ? null : (int) $data['max_devices']) : $before['max_devices'],
            'name_on_video' => (bool) ($data['name_on_video'] ?? $before['name_on_video']),
        ];

        $signedOut = DB::transaction(function () use ($academyId, $before, $after): int {
            WatchSettings::save($academyId, $after);

            return $before['max_devices'] === $after['max_devices'] ? 0 : $this->devices->apply($academyId, $after['max_devices']);
        });

        if ($before !== $after) {
            Audit::log('course.watch_settings', 'academy', $academyId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: $after + ['signed_out' => $signedOut], before: $before);
        }

        return $this->answer($academyId);
    }

    /** `learners_over` is a map of limit => learners signed in on more devices than that, now. */
    private function answer(string $academyId): JsonResponse
    {
        return response()->json(WatchSettings::of($academyId) + ['learners_over' => (object) $this->devices->learnersOver($academyId)]);
    }
}
