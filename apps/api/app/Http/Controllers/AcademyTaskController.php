<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Support\AuthContext;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * متابعة المهام — the office's shared list of what it has to come back to (`task.manage`: management
 * and supervision, never a teacher).
 *
 *   GET    /tasks                every open task (what waits now first, then the later ones)
 *   GET    /tasks?view=done      the finished ones, newest first, a page at a time
 *   GET    /tasks/summary        how many wait now: the menu's badge
 *   POST   /tasks                add one
 *   PATCH  /tasks/{id}           change its words, or move it to another time
 *   POST   /tasks/{id}/done      finish it · POST /tasks/{id}/reopen puts it back
 *   DELETE /tasks/{id}           remove one typed by mistake (kept in the table)
 *
 * A task waits NOW when it has no time, or its time has come. Moved to a later time it leaves that
 * list, and the badge, until then. An open task is never dropped by age.
 */
final class AcademyTaskController extends Controller
{
    /** Far above what an office keeps open; a list this long is read, not scrolled. */
    private const MAX_OPEN = 500;

    private const PAGE = 50;

    private const WAITING = '(due_at is null or due_at <= now())';

    public function index(Request $request): JsonResponse
    {
        $academyId = $this->academy();
        $data = $request->validate([
            'view' => ['sometimes', 'in:open,done'],
            'page' => ['sometimes', 'integer', 'min:1', 'max:1000'],
        ]);
        $counts = $this->counts($academyId);

        if (($data['view'] ?? 'open') === 'done') {
            $page = (int) ($data['page'] ?? 1);
            $rows = $this->tasks($academyId)->whereNotNull('done_at')
                ->orderByDesc('done_at')->orderByDesc('id')
                ->forPage($page, self::PAGE)->get();

            return response()->json([
                'rows' => $rows->map(fn (object $t): array => $this->row($t))->all(),
                'counts' => $counts,
                'more' => $counts['done'] > $page * self::PAGE,
            ]);
        }

        // What has waited longest comes first; one with no time has waited since it was typed.
        $rows = $this->tasks($academyId)->whereNull('done_at')
            ->orderByRaw('coalesce(due_at, created_at)')->orderBy('id')
            ->limit(self::MAX_OPEN)->get();

        return response()->json([
            'rows' => $rows->map(fn (object $t): array => $this->row($t))->all(),
            'counts' => $counts,
            'more' => false,
        ]);
    }

    public function summary(): JsonResponse
    {
        return response()->json(['waiting' => $this->tasks($this->academy())->whereNull('done_at')->whereRaw(self::WAITING)->count()]);
    }

    public function store(Request $request): JsonResponse
    {
        $academyId = $this->academy();
        $data = $request->validate($this->rules(required: true));
        $ctx = app(AuthContext::class);
        $id = (string) Str::uuid();

        DB::table('academy_tasks')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'title' => $this->title($data['title']),
            'note' => $this->clean($data['note'] ?? null),
            'due_at' => $this->instant($data['due_at'] ?? null),
            'created_by' => $ctx->userId,
            'created_by_name' => $this->myName(),
        ]);

        $this->audit('task.added', $id, after: ['title' => $this->title($data['title'])]);

        return response()->json($this->row($this->find($academyId, $id)), 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $academyId = $this->academy();
        $data = $request->validate($this->rules(required: false));
        $task = $this->find($academyId, $id);

        $changes = [];
        if (array_key_exists('title', $data)) {
            $changes['title'] = $this->title($data['title']);
        }
        if (array_key_exists('note', $data)) {
            $changes['note'] = $this->clean($data['note']);
        }
        if (array_key_exists('due_at', $data)) {
            $changes['due_at'] = $this->instant($data['due_at']);
        }

        if ($changes !== []) {
            DB::table('academy_tasks')->where('id', $id)->update([...$changes, 'updated_at' => DB::raw('now()')]);
            $this->audit('task.changed', $id, after: $changes, before: array_intersect_key(
                ['title' => $task->title, 'note' => $task->note, 'due_at' => $task->due_at],
                $changes,
            ));
        }

        return response()->json($this->row($this->find($academyId, $id)));
    }

    public function done(string $id): JsonResponse
    {
        $academyId = $this->academy();
        $task = $this->find($academyId, $id);

        // Two people pressing it: the first one did it.
        if ($task->done_at === null) {
            DB::table('academy_tasks')->where('id', $id)->whereNull('done_at')->update([
                'done_at' => DB::raw('now()'),
                'done_by' => app(AuthContext::class)->userId,
                'done_by_name' => $this->myName(),
                'updated_at' => DB::raw('now()'),
            ]);
            $this->audit('task.done', $id, after: ['title' => $task->title]);
        }

        return response()->json($this->row($this->find($academyId, $id)));
    }

    public function reopen(string $id): JsonResponse
    {
        $academyId = $this->academy();
        $task = $this->find($academyId, $id);

        if ($task->done_at !== null) {
            DB::table('academy_tasks')->where('id', $id)->update([
                'done_at' => null, 'done_by' => null, 'done_by_name' => null, 'updated_at' => DB::raw('now()'),
            ]);
            $this->audit('task.reopened', $id, after: ['title' => $task->title]);
        }

        return response()->json($this->row($this->find($academyId, $id)));
    }

    public function destroy(string $id): JsonResponse
    {
        $academyId = $this->academy();
        $task = $this->find($academyId, $id);

        DB::table('academy_tasks')->where('id', $id)->update([
            'deleted_at' => DB::raw('now()'),
            'deleted_by' => app(AuthContext::class)->userId,
        ]);
        $this->audit('task.removed', $id, before: ['title' => $task->title, 'note' => $task->note, 'done' => $task->done_at !== null]);

        return response()->json(['ok' => true]);
    }

    /** The signed-in academy, after the capability check. */
    private function academy(): string
    {
        Gate::authorize('task.manage');
        $academyId = app(AuthContext::class)->academyId;
        abort_if($academyId === null, 404, 'No academy.');

        return (string) $academyId;
    }

    private function tasks(string $academyId): Builder
    {
        return DB::table('academy_tasks')->where('academy_id', $academyId)->whereNull('deleted_at');
    }

    private function find(string $academyId, string $id): object
    {
        $task = $this->tasks($academyId)->where('id', $id)->first();
        abort_if($task === null, 404, 'Task not found.');

        return $task;
    }

    /** @return array{waiting: int, later: int, done: int} */
    private function counts(string $academyId): array
    {
        $c = $this->tasks($academyId)->selectRaw(
            'count(*) filter (where done_at is null and '.self::WAITING.') as waiting,
             count(*) filter (where done_at is null and not '.self::WAITING.') as later,
             count(*) filter (where done_at is not null) as done'
        )->first();

        return ['waiting' => (int) $c->waiting, 'later' => (int) $c->later, 'done' => (int) $c->done];
    }

    /** @return array<string, mixed> */
    private function row(object $t): array
    {
        $iso = static fn (?string $at): ?string => $at !== null ? Carbon::parse($at)->toIso8601String() : null;

        return [
            'id' => (string) $t->id,
            'title' => (string) $t->title,
            'note' => $t->note,
            'due_at' => $iso($t->due_at),
            'created_by' => $t->created_by_name,
            'created_at' => $iso($t->created_at),
            'done_at' => $iso($t->done_at),
            'done_by' => $t->done_by_name,
        ];
    }

    /** @return array<string, list<mixed>> */
    private function rules(bool $required): array
    {
        return [
            'title' => [$required ? 'required' : 'sometimes', 'string', 'max:200'],
            'note' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'due_at' => ['sometimes', 'nullable', 'date'],
        ];
    }

    private function title(string $title): string
    {
        $title = trim($title);
        if ($title === '') {
            throw ValidationException::withMessages(['title' => ['Write the task. / اكتب المهمة.']]);
        }

        return $title;
    }

    private function clean(?string $text): ?string
    {
        $text = trim((string) $text);

        return $text !== '' ? $text : null;
    }

    /** The instant as text WITH its offset: a bare Carbon binds without one and lands hours off. */
    private function instant(?string $at): ?string
    {
        return $at !== null && $at !== '' ? Carbon::parse($at)->utc()->toIso8601String() : null;
    }

    /** The Super Admin working inside an academy has no row in its users: the name is then left out. */
    private function myName(): ?string
    {
        $name = DB::table('users')->where('id', app(AuthContext::class)->userId)->value('full_name');

        return $name !== null ? (string) $name : null;
    }

    /**
     * @param  array<string, mixed>|null  $after
     * @param  array<string, mixed>|null  $before
     */
    private function audit(string $action, string $id, ?array $after = null, ?array $before = null): void
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, 'academy_task', $id, (string) $ctx->academyId, $ctx->userId, $ctx->role, after: $after, before: $before);
    }
}
