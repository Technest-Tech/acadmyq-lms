<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\Capacity;
use App\Services\Lms\LearnerIntake;
use App\Support\Audit;
use App\Support\Lms\LearnerSheet;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * Students the trainer brings in (docs/lms/v1 V1-10). Gated by `access_code.manage`, the "who may get
 * in" capability. The rules are {@see LearnerIntake}'s; reading the file is {@see LearnerSheet}'s.
 */
final class LearnerIntakeController extends Controller
{
    use InteractsWithLms;

    public function __construct(private readonly LearnerIntake $intake) {}

    /**
     * POST /api/courses/learners — one student, typed in.
     *
     * `status` is `created`, `opened` (the email had an account, and got at least one course) or
     * `unchanged`. 422 `learner_<reason>` over the field, 422 `site_lapsed`, 402 `learner_limit_reached`.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('access_code.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'full_name' => ['nullable', 'string', 'max:255'],
            'email' => ['nullable', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:64'],
        ]);
        $courseIds = $this->courseIds($request);

        $row = $this->intake->check($academyId, [$data])[0];
        if ($row['reason'] !== null) {
            $field = match ($row['reason']) {
                'name_missing' => 'full_name',
                'phone_invalid' => 'phone',
                default => 'email',
            };
            Refusal::field($field, 'learner_'.$row['reason'], 'This student cannot be added: '.str_replace('_', ' ', $row['reason']).'.');
        }

        $result = $this->intake->add($academyId, [$data], $courseIds);
        $learnerId = (string) $result['rows'][0]['learner_id'];
        $status = $result['created'] === 1 ? 'created' : ($result['opened'] === 1 ? 'opened' : 'unchanged');
        if ($status !== 'unchanged') {
            Audit::log('learner.add', 'learner', $learnerId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: ['status' => $status, 'course_ids' => $courseIds]);
        }

        return response()->json(['status' => $status, 'learner_id' => $learnerId], $status === 'created' ? 201 : 200);
    }

    /** POST /api/courses/learners/import/preview — what a file would do, row by row. Writes nothing. */
    public function preview(Request $request): JsonResponse
    {
        Gate::authorize('access_code.manage');
        $academyId = $this->currentAcademyId();
        $file = $request->file('file');
        if (! $file instanceof UploadedFile || ! $file->isValid()) {
            Refusal::field('file', 'import_unreadable', 'Choose a file.');
        }
        if ($file->getSize() > 2 * 1024 * 1024) {
            Refusal::field('file', 'import_too_long', 'The file is too large.', ['max' => LearnerSheet::MAX_ROWS]);
        }

        $rows = $this->intake->check($academyId, LearnerSheet::read($file->getRealPath()));
        $counts = array_count_values(array_column($rows, 'state')) + ['new' => 0, 'existing' => 0, 'duplicate' => 0, 'error' => 0];
        $seats = Capacity::learnerSeats($academyId);

        return response()->json([
            'rows' => $rows,
            'counts' => $counts,
            'seats' => $seats,
            'fits' => $seats['left'] === null || $counts['new'] <= $seats['left'],
        ]);
    }

    /**
     * POST /api/courses/learners/import — the rows of a preview. They are checked again, and the ones
     * that are not good are left out and counted in `skipped`.
     */
    public function import(Request $request): JsonResponse
    {
        Gate::authorize('access_code.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate([
            'rows' => ['required', 'array', 'min:1', 'max:'.LearnerSheet::MAX_ROWS],
            'rows.*' => ['array:line,full_name,email,phone'],
            'rows.*.line' => ['nullable', 'integer'],
            'rows.*.full_name' => ['nullable', 'string'],
            'rows.*.email' => ['nullable', 'string'],
            'rows.*.phone' => ['nullable', 'string'],
        ]);
        $courseIds = $this->courseIds($request);

        $result = $this->intake->add($academyId, array_values($data['rows']), $courseIds);
        unset($result['rows']);
        if ($result['created'] + $result['opened'] > 0) {
            Audit::log('learner.import', 'academy', $academyId, $academyId, $this->ctx()->userId, $this->ctx()->role,
                after: $result + ['course_ids' => $courseIds]);
        }

        return response()->json($result);
    }

    /** POST /api/courses/learners/{id}/invite — send the student a new link to choose a password. */
    public function invite(string $id): JsonResponse
    {
        Gate::authorize('access_code.manage');
        $academyId = $this->currentAcademyId();
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $id)
            ->first(['id', 'full_name', 'email', 'phone', 'status']);
        abort_if($learner === null, 404, 'Learner not found.');

        $this->intake->reinvite($academyId, $learner);
        Audit::log('learner.invite', 'learner', $id, $academyId, $this->ctx()->userId, $this->ctx()->role);

        return response()->json(['ok' => true]);
    }

    /**
     * The courses to open, all of them this academy's. A draft may be picked: it shows once published.
     *
     * @return list<string>
     */
    private function courseIds(Request $request): array
    {
        $ids = $request->validate([
            'course_ids' => ['sometimes', 'array', 'max:200'],
            'course_ids.*' => ['uuid'],
        ])['course_ids'] ?? [];
        $ids = array_values(array_unique(array_map('strtolower', $ids)));
        $found = $ids === [] ? 0 : DB::table('courses')->where('academy_id', $this->currentAcademyId())
            ->whereIn('id', $ids)->whereNull('deleted_at')->count();
        if ($found !== count($ids)) {
            Refusal::field('course_ids', 'course_gone', 'One of these courses is not here any more.');
        }

        return $ids;
    }
}
