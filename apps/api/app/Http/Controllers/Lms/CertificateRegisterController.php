<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\CertificateRegister;
use App\Services\Lms\Certificates;
use App\Support\Audit;
use App\Support\Lms\Refusal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The certificates the trainer's learners hold ({@see CertificateRegister}). Seeing them is seeing the
 * learners (`learner.read`); what changes one is `course.manage`, and all of it is in the audit log.
 */
final class CertificateRegisterController extends Controller
{
    use InteractsWithLms;

    /** GET /api/courses/certificates?search=&course_id=&status=&offset=, or all=1 for a file */
    public function index(Request $request): JsonResponse
    {
        Gate::authorize('learner.read');
        $filters = $request->validate([
            'search' => ['sometimes', 'nullable', 'string', 'max:200'],
            'course_id' => ['sometimes', 'nullable', 'uuid'],
            'status' => ['sometimes', 'nullable', 'in:VALID,REVOKED'],
            'offset' => ['sometimes', 'integer', 'min:0'],
            'all' => ['sometimes', 'boolean'],
        ]);

        return response()->json(CertificateRegister::list($this->currentAcademyId(), $filters));
    }

    /** GET /api/courses/certificates/print?ids[]=: ready to draw, for a view or a PDF of several. */
    public function print(Request $request): JsonResponse
    {
        Gate::authorize('learner.read');
        $ids = $request->validate([
            'ids' => ['required', 'array', 'min:1', 'max:'.CertificateRegister::PAGE],
            'ids.*' => ['uuid'],
        ])['ids'];

        return response()->json(['certificates' => CertificateRegister::print($this->currentAcademyId(), array_values($ids))]);
    }

    /** GET /api/courses/certificates/candidates?course_id=&search=: who can be given one by hand. */
    public function candidates(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $data = $request->validate([
            'course_id' => ['required', 'uuid'],
            'search' => ['sometimes', 'nullable', 'string', 'max:200'],
        ]);
        $course = (string) $this->findCourse($data['course_id'])->id;

        return response()->json(['learners' => CertificateRegister::candidates($this->currentAcademyId(), $course, $data['search'] ?? null)]);
    }

    /**
     * POST /api/courses/certificates {learner_id, course_id}
     *
     * Whatever the learner has finished and whatever the course gives by itself: it is the trainer who
     * says so. As the settings are now, and the learner is written to as for any other.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('course.manage');
        $academyId = $this->currentAcademyId();
        $data = $request->validate(['learner_id' => ['required', 'uuid'], 'course_id' => ['required', 'uuid']]);
        $courseId = (string) $this->findCourse($data['course_id'])->id;

        $enrolled = DB::table('enrollments')->where('academy_id', $academyId)->where('learner_id', $data['learner_id'])
            ->where('course_id', $courseId)->where('status', 'ACTIVE')->exists();
        if (! $enrolled) {
            Refusal::field('learner_id', 'not_enrolled', 'This learner is not in the course.');
        }
        $held = Certificates::find($academyId, $data['learner_id'], $courseId);
        if ($held !== null) {
            $held->revoked_at === null
                ? Refusal::field('learner_id', 'certificate_exists', 'This learner already has the certificate of this course.')
                : Refusal::field('learner_id', 'certificate_revoked', 'This learner had a certificate that was revoked. Restore that one.');
        }

        $certificate = Certificates::issue($academyId, $data['learner_id'], $courseId);
        $this->log('issue', (string) $certificate->id, after: Certificates::facts($certificate));

        return $this->answer((string) $certificate->id, 201);
    }

    /** PATCH /api/courses/certificates/{id} {learner_name}: on the same number, and on the certificate alone. */
    public function update(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $certificate = $this->find($id);
        $name = trim($request->validate(['learner_name' => ['required', 'string', 'max:'.Certificates::NAME_LENGTH]])['learner_name']);
        if ($name !== (string) $certificate->learner_name) {
            Certificates::rename($this->currentAcademyId(), $id, $name);
            $this->log('rename', $id, after: ['learner_name' => $name], before: ['learner_name' => (string) $certificate->learner_name]);
        }

        return $this->answer($id);
    }

    /** POST /api/courses/certificates/{id}/revoke {reason}: the reason is for the trainer, and is shown to nobody else. */
    public function revoke(Request $request, string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $certificate = $this->find($id);
        $reason = trim($request->validate(['reason' => ['required', 'string', 'max:'.Certificates::REASON_LENGTH]])['reason']);
        if (Certificates::revoke($this->currentAcademyId(), $id, $reason)) {
            $this->log('revoke', $id, after: ['serial' => (string) $certificate->serial, 'reason' => $reason]);
        }

        return $this->answer($id);
    }

    /** POST /api/courses/certificates/{id}/restore */
    public function restore(string $id): JsonResponse
    {
        Gate::authorize('course.manage');
        $certificate = $this->find($id);
        if (Certificates::restore($this->currentAcademyId(), $id)) {
            $this->log('restore', $id, after: ['serial' => (string) $certificate->serial], before: ['reason' => $certificate->revoked_reason]);
        }

        return $this->answer($id);
    }

    private function find(string $id): object
    {
        return Certificates::byId($this->currentAcademyId(), $id) ?? abort(404, 'Certificate not found.');
    }

    private function answer(string $id, int $status = 200): JsonResponse
    {
        return response()->json(['certificate' => CertificateRegister::one($this->currentAcademyId(), $id)], $status);
    }

    /**
     * @param  array<string,mixed>  $after
     * @param  array<string,mixed>|null  $before
     */
    private function log(string $act, string $id, array $after, ?array $before = null): void
    {
        Audit::log("course_certificate.{$act}", 'course_certificate', $id, $this->currentAcademyId(), $this->ctx()->userId, $this->ctx()->role,
            after: $after, before: $before);
    }
}
