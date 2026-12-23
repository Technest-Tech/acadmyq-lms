<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Ai\AcademyAssistant;
use App\Services\Ai\AiBudget;
use App\Support\AuthContext;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * المساعد الذكي in the panel ({@see AcademyAssistant}): ask a question, read a past conversation.
 * `assistant.use`; the routes are gated on the opt-in `ai.assistant`. A person reads only their own
 * conversations — what one asked about money is not another's to read.
 *
 * The academy sees how much of its month is used as a share, never as money: the dollars are the
 * platform's cost, not the client's bill.
 */
final class AssistantController extends Controller
{
    public function __construct(private readonly AcademyAssistant $assistant, private readonly AiBudget $budget) {}

    /** GET /api/assistant — where the month stands and the person's recent conversations. */
    public function show(): JsonResponse
    {
        Gate::authorize('assistant.use');
        $ctx = $this->context();

        $recent = DB::select(
            'select t.conversation_id,
                    (array_agg(t.question order by t.created_at, t.id))[1] as first_question,
                    count(*) as questions,
                    max(t.created_at) as last_at
               from ai_assistant_turns t
              where t.academy_id = ? and t.user_id = ?
              group by t.conversation_id
              order by max(t.created_at) desc
              limit 40',
            [$ctx->academyId, $ctx->userId],
        );

        return response()->json([
            'standing' => self::present($this->budget->standing((string) $ctx->academyId)),
            'conversations' => array_map(fn (object $c): array => [
                'id' => (string) $c->conversation_id,
                'title' => mb_substr((string) $c->first_question, 0, 80),
                'questions' => (int) $c->questions,
                'last_at' => self::iso((string) $c->last_at),
            ], $recent),
        ]);
    }

    /** GET /api/assistant/conversations/{id} — one of the person's own conversations. */
    public function conversation(string $id): JsonResponse
    {
        Gate::authorize('assistant.use');
        $ctx = $this->context();

        $turns = DB::table('ai_assistant_turns')
            ->where('academy_id', $ctx->academyId)->where('user_id', $ctx->userId)->where('conversation_id', $id)
            ->orderBy('created_at')->orderBy('id')
            ->get(['id', 'question', 'answer', 'status', 'tools', 'created_at']);
        if ($turns->isEmpty()) {
            abort(404);
        }

        return response()->json([
            'id' => $id,
            'turns' => $turns->map(fn (object $t): array => [
                'id' => (string) $t->id,
                'question' => (string) $t->question,
                'answer' => $t->answer !== null ? (string) $t->answer : null,
                'status' => (string) $t->status,
                'sources' => json_decode((string) $t->tools, true) ?: [],
                'created_at' => self::iso((string) $t->created_at),
            ])->all(),
        ]);
    }

    /** POST /api/assistant/ask {question, conversation_id?} */
    public function ask(Request $request): JsonResponse
    {
        Gate::authorize('assistant.use');
        $ctx = $this->context();

        $data = $request->validate([
            'question' => ['required', 'string', 'min:2', 'max:1000'],
            'conversation_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        $result = $this->assistant->ask($ctx, (string) $data['question'], $data['conversation_id'] ?? null);

        return response()->json([
            'status' => $result['status'],
            'answer' => $result['answer'],
            'error' => $result['error'],
            'conversation_id' => $result['conversation_id'],
            'turn_id' => $result['turn_id'],
            'sources' => $result['sources'],
            'standing' => self::present($result['standing']),
        ]);
    }

    /**
     * @param  array{state: string, spent_micros: int, cap_micros: int}  $standing
     * @return array{state: string, used_percent: int}
     */
    private static function present(array $standing): array
    {
        $cap = max(1, (int) $standing['cap_micros']);

        return [
            'state' => $standing['state'],
            'used_percent' => (int) min(100, floor($standing['spent_micros'] * 100 / $cap)),
        ];
    }

    /** A timestamp every browser parses the same way (Postgres prints "2026-12-23 10:11:12+00"). */
    private static function iso(string $at): string
    {
        return CarbonImmutable::parse($at)->utc()->toIso8601ZuluString();
    }

    private function context(): AuthContext
    {
        $ctx = app(AuthContext::class);
        if ($ctx->academyId === null) {
            abort(403, 'Enter an academy to use its assistant.');
        }

        return $ctx;
    }
}
