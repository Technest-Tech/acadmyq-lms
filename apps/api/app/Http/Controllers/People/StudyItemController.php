<?php

declare(strict_types=1);

namespace App\Http\Controllers\People;

use App\Http\Controllers\Controller;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\StudentTeachers;
use App\Support\StudyItems;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * الواجبات والمواد — homework and study material a teacher hands a student or a whole group. The
 * parent reads them on their page (`/p/{token}`, GuardianPortal); this is the staff side.
 *
 *   GET    /study-items?student_id=|group_id=   what this student (or group) was given
 *   POST   /study-items                         add one (multipart: an optional `file`)
 *   PATCH  /study-items/{id}                    correct it, or record how the homework went
 *   DELETE /study-items/{id}                    remove it (kept, never shown again)
 *
 * Reading rides `student.read` (a group: `group.read`). Writing is for whoever writes about
 * students already — `student_report.submit` (a teacher's monthly reports) or
 * `session.write_report` (the lesson report) — so no new capability was filed. A TEACHER is
 * confined to the students they teach and the groups they run, on every route.
 */
final class StudyItemController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'student_id' => ['required_without:group_id', 'nullable', 'uuid'],
            'group_id' => ['required_without:student_id', 'nullable', 'uuid'],
        ]);
        $studentId = $data['student_id'] ?? null;
        $groupId = $studentId === null ? ($data['group_id'] ?? null) : null;

        Gate::authorize($studentId !== null ? 'student.read' : 'group.read');
        $this->assertReach($studentId, $groupId);

        if ($studentId !== null) {
            $rows = StudyItems::forStudents([$studentId]);
        } else {
            $rows = DB::table('study_items as i')
                ->leftJoin('teachers as t', 't.id', '=', 'i.teacher_id')
                ->whereNull('i.deleted_at')
                ->where('i.group_id', $groupId)
                ->orderByDesc('i.created_at')
                ->get(['i.id', 'i.kind', 'i.title', 'i.body', 'i.due_on', 'i.link_url', 'i.file_key', 'i.file_name',
                    'i.file_mime', 'i.file_size', 'i.status', 'i.status_at', 'i.created_at', 'i.group_id',
                    't.full_name as teacher_name', DB::raw('null as group_name')]);
        }

        return response()->json([
            'items' => $rows->map(fn (object $r): array => $this->present($r))->values()->all(),
            'can_write' => $this->canWrite(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->authorizeWrite();

        $data = $request->validate([
            'kind' => ['required', Rule::in(StudyItems::KINDS)],
            'student_id' => ['required_without:group_id', 'nullable', 'uuid'],
            'group_id' => ['required_without:student_id', 'nullable', 'uuid'],
            'title' => ['required', 'string', 'max:'.StudyItems::MAX_TITLE],
            'body' => ['sometimes', 'nullable', 'string', 'max:'.StudyItems::MAX_BODY],
            'due_on' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'link_url' => ['sometimes', 'nullable', 'url:http,https', 'max:2000'],
            'file' => ['sometimes', 'nullable', 'file', 'mimes:'.StudyItems::FILE_MIMES, 'max:'.StudyItems::MAX_FILE_KB],
        ]);

        $studentId = $data['student_id'] ?? null;
        $groupId = $studentId === null ? ($data['group_id'] ?? null) : null;
        if (trim((string) $data['title']) === '') {
            throw ValidationException::withMessages(['title' => ['Write a title. / اكتب عنواناً.']]);
        }
        if ($data['kind'] === 'MATERIAL' && ! $request->hasFile('file') && empty($data['link_url'])) {
            throw ValidationException::withMessages([
                'file' => ['Attach a file or paste a link. / أرفق ملفاً أو ضع رابطاً.'],
            ]);
        }

        $this->assertTargetExists($studentId, $groupId);
        $this->assertReach($studentId, $groupId);

        $ctx = app(AuthContext::class);
        $academyId = (string) $ctx->academyId;
        $id = (string) Str::uuid();
        $file = $request->hasFile('file') ? StudyItems::storeFile($request->file('file'), $academyId, $id) : [];

        DB::table('study_items')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'kind' => $data['kind'],
            'student_id' => $studentId,
            'group_id' => $groupId,
            'teacher_id' => $this->callerTeacherId(),
            'title' => trim((string) $data['title']),
            'body' => $this->clean($data['body'] ?? null),
            'due_on' => $data['kind'] === 'HOMEWORK' ? ($data['due_on'] ?? null) : null,
            'link_url' => $this->clean($data['link_url'] ?? null),
            'created_by' => $ctx->userId !== '' ? $ctx->userId : null,
            'created_at' => now(),
            ...$file,
        ]);

        Audit::log('study_item.created', 'study_item', $id, $academyId, $ctx->userId, $ctx->role, after: [
            'kind' => $data['kind'], 'title' => trim((string) $data['title']), 'student_id' => $studentId, 'group_id' => $groupId,
        ]);

        return response()->json($this->present($this->find($id)), 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $this->authorizeWrite();
        $row = $this->find($id);
        $this->assertReach($row->student_id !== null ? (string) $row->student_id : null, $row->group_id !== null ? (string) $row->group_id : null);

        $data = $request->validate([
            'title' => ['sometimes', 'string', 'max:'.StudyItems::MAX_TITLE],
            'body' => ['sometimes', 'nullable', 'string', 'max:'.StudyItems::MAX_BODY],
            'due_on' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'link_url' => ['sometimes', 'nullable', 'url:http,https', 'max:2000'],
            'status' => ['sometimes', Rule::in(StudyItems::STATUSES)],
        ]);

        $patch = [];
        if (array_key_exists('title', $data)) {
            if (trim((string) $data['title']) === '') {
                throw ValidationException::withMessages(['title' => ['Write a title. / اكتب عنواناً.']]);
            }
            $patch['title'] = trim((string) $data['title']);
        }
        if (array_key_exists('body', $data)) {
            $patch['body'] = $this->clean($data['body']);
        }
        if (array_key_exists('due_on', $data) && $row->kind === 'HOMEWORK') {
            $patch['due_on'] = $data['due_on'];
        }
        if (array_key_exists('link_url', $data)) {
            $link = $this->clean($data['link_url']);
            if ($link === null && $row->kind === 'MATERIAL' && $row->file_key === null) {
                throw ValidationException::withMessages([
                    'link_url' => ['This material is only its link. / هذه المادة ليس فيها غير الرابط.'],
                ]);
            }
            $patch['link_url'] = $link;
        }
        // How a homework went is one student's result: a group's homework has no single answer.
        if (array_key_exists('status', $data) && $row->kind === 'HOMEWORK' && $row->student_id !== null && $data['status'] !== $row->status) {
            $patch['status'] = $data['status'];
            $patch['status_at'] = $data['status'] === 'ASSIGNED' ? null : now();
        }

        if ($patch !== []) {
            DB::table('study_items')->where('id', $id)->update([...$patch, 'updated_at' => now()]);
            $ctx = app(AuthContext::class);
            Audit::log('study_item.updated', 'study_item', $id, (string) $ctx->academyId, $ctx->userId, $ctx->role,
                after: array_map(fn ($v) => $v instanceof \DateTimeInterface ? $v->format(DATE_ATOM) : $v, $patch),
                before: ['title' => $row->title, 'status' => $row->status]);
        }

        return response()->json($this->present($this->find($id)));
    }

    public function destroy(string $id): JsonResponse
    {
        $this->authorizeWrite();
        $row = $this->find($id);
        $this->assertReach($row->student_id !== null ? (string) $row->student_id : null, $row->group_id !== null ? (string) $row->group_id : null);

        $ctx = app(AuthContext::class);
        DB::table('study_items')->where('id', $id)->update([
            'deleted_at' => now(),
            'deleted_by' => $ctx->userId !== '' ? $ctx->userId : null,
            'updated_at' => now(),
        ]);
        StudyItems::deleteFile($row->file_key);
        Audit::log('study_item.deleted', 'study_item', $id, (string) $ctx->academyId, $ctx->userId, $ctx->role,
            before: ['kind' => $row->kind, 'title' => $row->title]);

        return response()->json(['deleted' => true]);
    }

    private function canWrite(): bool
    {
        return Gate::any(['student_report.submit', 'session.write_report']);
    }

    private function authorizeWrite(): void
    {
        if (! $this->canWrite()) {
            abort(403, 'This action is unauthorized.');
        }
    }

    private function find(string $id): object
    {
        if (! Str::isUuid($id)) {
            abort(404, 'Not found.');
        }
        $row = DB::table('study_items as i')
            ->leftJoin('teachers as t', 't.id', '=', 'i.teacher_id')
            ->leftJoin('class_groups as g', 'g.id', '=', 'i.group_id')
            ->where('i.id', $id)
            ->whereNull('i.deleted_at')
            ->first(['i.*', 't.full_name as teacher_name', 'g.name as group_name']);
        if ($row === null) {
            abort(404, 'Not found.');
        }

        return $row;
    }

    private function assertTargetExists(?string $studentId, ?string $groupId): void
    {
        $exists = $studentId !== null
            ? DB::table('students')->where('id', $studentId)->whereNull('deleted_at')->exists()
            : DB::table('class_groups')->where('id', $groupId)->exists();
        if (! $exists) {
            throw ValidationException::withMessages([
                $studentId !== null ? 'student_id' : 'group_id' => ['Not found. / غير موجود.'],
            ]);
        }
    }

    /** A TEACHER reaches the students they teach (privately or in one of their groups) and their own groups. */
    private function assertReach(?string $studentId, ?string $groupId): void
    {
        if (app(AuthContext::class)->role !== 'TEACHER') {
            return;
        }
        $teacherId = $this->callerTeacherId();
        if ($teacherId === null) {
            abort(403, 'Not your student.');
        }

        if ($studentId !== null) {
            $inOwnGroup = DB::table('class_group_members as m')
                ->join('class_groups as g', 'g.id', '=', 'm.group_id')
                ->where('m.student_id', $studentId)
                ->where('m.status', 'ACTIVE')
                ->where('g.teacher_id', $teacherId)
                ->exists();
            if (! StudentTeachers::teaches($studentId, $teacherId) && ! $inOwnGroup) {
                abort(403, 'Not your student.');
            }

            return;
        }

        if (! DB::table('class_groups')->where('id', $groupId)->where('teacher_id', $teacherId)->exists()) {
            abort(403, 'Not your group.');
        }
    }

    private function callerTeacherId(): ?string
    {
        $userId = app(AuthContext::class)->userId;
        if ($userId === '') {
            return null;
        }
        $id = DB::table('teachers')->where('user_id', $userId)->value('id');

        return $id !== null ? (string) $id : null;
    }

    private function clean(mixed $value): ?string
    {
        $text = trim((string) ($value ?? ''));

        return $text !== '' ? $text : null;
    }

    /** @return array<string, mixed> */
    private function present(object $r): array
    {
        $file = StudyItems::fileOf($r);

        return [
            'id' => (string) $r->id,
            'kind' => (string) $r->kind,
            'title' => (string) $r->title,
            'body' => $r->body,
            'due_on' => $r->due_on,
            'link_url' => $r->link_url,
            'file' => $file !== null ? [...$file, 'url' => StudyItems::fileUrl((string) $r->file_key, $file['name'])] : null,
            'status' => (string) $r->status,
            'status_at' => $r->status_at !== null ? Carbon::parse($r->status_at)->utc()->toIso8601String() : null,
            'created_at' => Carbon::parse($r->created_at)->utc()->toIso8601String(),
            'teacher_name' => $r->teacher_name ?? null,
            // Set when the item was given to a whole group: it has no single student's result.
            'group_id' => $r->group_id !== null ? (string) $r->group_id : null,
            'group_name' => $r->group_name ?? null,
        ];
    }
}
