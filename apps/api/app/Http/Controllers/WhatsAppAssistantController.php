<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use App\Services\Whatsapp\Assistant;
use App\Services\Whatsapp\AssistantReport;
use App\Support\Audit;
use App\Support\AuthContext;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * WhatsApp page → مساعد واتساب ({@see Assistant}): make the academy's assistant group, pick the
 * hours of the daily summary, send one now, read what was sent. `settings.manage`, like the number
 * itself; the routes are gated on the opt-in `whatsapp.assistant`.
 */
final class WhatsAppAssistantController extends Controller
{
    public function __construct(private readonly Assistant $assistant, private readonly AssistantReport $report) {}

    /** GET /api/whatsapp-assistant */
    public function show(): JsonResponse
    {
        Gate::authorize('settings.manage');

        return response()->json($this->present($this->context()->academyId));
    }

    /** POST /api/whatsapp-assistant/group {name, members: [phone]} — make the group and link it. */
    public function createGroup(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $ctx = $this->context();

        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'members' => ['required', 'array', 'min:1', 'max:10'],
            'members.*' => ['required', 'string', 'max:30'],
        ]);
        if ($this->assistant->row($ctx->academyId) !== null) {
            return response()->json(['error' => 'already_linked', 'message' => 'This academy already has an assistant group. Unlink it first.'], 409);
        }

        $phones = [];
        foreach ($data['members'] as $raw) {
            $digits = (string) preg_replace('/\D+/', '', (string) preg_replace('/^\s*00/', '', $raw));
            if (preg_match('/^[1-9]\d{7,14}$/', $digits) !== 1) {
                return response()->json(['error' => 'bad_number', 'message' => "Not a full number with its country code: {$raw}", 'number' => $raw], 422);
            }
            $phones[$digits] = $digits;
        }

        $made = $this->assistant->createGroup($ctx->academyId, trim($data['name']), array_values($phones), $ctx->userId, CarbonImmutable::now());
        if (! $made['ok']) {
            $notConnected = $made['error'] === 'not_connected' || str_starts_with((string) $made['error'], 'http_409');

            return response()->json([
                'error' => $notConnected ? 'not_connected' : 'group_not_created',
                'message' => $notConnected ? 'Link the WhatsApp number first.' : 'WhatsApp did not create the group. Check the numbers and try again.',
                'detail' => $made['error'],
            ], $notConnected ? 409 : 502);
        }

        Audit::log('whatsapp_assistant.group_created', 'academy', $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role, after: ['name' => trim($data['name']), 'members' => count($phones)]);

        return response()->json($this->present($ctx->academyId), 201);
    }

    /** POST /api/whatsapp-assistant/number {phone} — send the day's calendar to one private number. */
    public function linkNumber(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $ctx = $this->context();

        $data = $request->validate(['phone' => ['required', 'string', 'max:30']]);
        if ($this->assistant->row($ctx->academyId) !== null) {
            return response()->json(['error' => 'already_linked', 'message' => 'This academy already has an assistant. Unlink it first.'], 409);
        }
        $digits = (string) preg_replace('/\D+/', '', (string) preg_replace('/^\s*00/', '', $data['phone']));
        if (preg_match('/^[1-9]\d{7,14}$/', $digits) !== 1) {
            return response()->json(['error' => 'bad_number', 'message' => "Not a full number with its country code: {$data['phone']}", 'number' => $data['phone']], 422);
        }

        $this->assistant->linkNumber($ctx->academyId, $digits, $ctx->userId, CarbonImmutable::now());
        Audit::log('whatsapp_assistant.number_linked', 'academy', $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role, after: ['phone' => $digits]);

        return response()->json($this->present($ctx->academyId), 201);
    }

    /** PUT /api/whatsapp-assistant — the summary's hours and parts, answers on/off, pause. */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $ctx = $this->context();

        $data = $request->validate([
            'digest_times' => ['sometimes', 'array', 'max:6'],
            'digest_times.*' => ['string', 'regex:/^([01]\d|2[0-3]):[0-5]\d$/'],
            'digest_lessons' => ['sometimes', 'boolean'],
            'digest_trials' => ['sometimes', 'boolean'],
            'digest_show_status' => ['sometimes', 'boolean'],
            'digest_compact' => ['sometimes', 'boolean'],
            'replies_enabled' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ]);
        if ($this->assistant->row($ctx->academyId) === null) {
            abort(404, 'No assistant group yet.');
        }

        if (array_key_exists('digest_times', $data)) {
            $times = array_values(array_unique($data['digest_times']));
            sort($times);
            $data['digest_times'] = json_encode($times);
        }
        if ($data !== []) {
            DB::table('whatsapp_assistants')->where('academy_id', $ctx->academyId)->update($data + ['updated_at' => now()]);
            if (array_key_exists('replies_enabled', $data) || array_key_exists('is_active', $data)) {
                $this->assistant->syncListening($ctx->academyId);
            }
            Audit::log('whatsapp_assistant.updated', 'academy', $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role, after: $data);
        }

        return response()->json($this->present($ctx->academyId));
    }

    /** POST /api/whatsapp-assistant/send-now — post today's summary to the group now. */
    public function sendNow(): JsonResponse
    {
        Gate::authorize('settings.manage');
        $ctx = $this->context();
        if ($this->assistant->row($ctx->academyId) === null) {
            abort(404, 'No assistant group yet.');
        }

        $result = $this->assistant->sendDigest($ctx->academyId, CarbonImmutable::now());
        if ($result['sent'] === 0) {
            return response()->json(['error' => 'not_sent', 'message' => 'The summary did not go out. Check that the number is linked.', 'detail' => $result['error']] + $this->present($ctx->academyId), 409);
        }

        return response()->json($this->present($ctx->academyId));
    }

    /** DELETE /api/whatsapp-assistant — unlink the group (it stays on WhatsApp). */
    public function destroy(): JsonResponse
    {
        Gate::authorize('settings.manage');
        $ctx = $this->context();

        $this->assistant->unlink($ctx->academyId);
        Audit::log('whatsapp_assistant.unlinked', 'academy', $ctx->academyId, $ctx->academyId, $ctx->userId, $ctx->role);

        return response()->json($this->present($ctx->academyId));
    }

    /** @return array<string, mixed> */
    private function present(string $academyId): array
    {
        $row = $this->assistant->row($academyId);
        $messages = DB::table('whatsapp_assistant_messages')
            ->where('academy_id', $academyId)
            ->orderByDesc('created_at')->orderByDesc('id')
            ->limit(20)
            ->get(['id', 'kind', 'command', 'asked_by_name', 'asked_by_phone', 'status', 'error', 'created_at']);

        return [
            'assistant' => $row === null ? null : [
                'mode' => $row->group_jid !== null ? 'GROUP' : 'NUMBER',
                'group_name' => $row->group_name,
                'recipient_phone' => $row->recipient_phone,
                'invite_link' => $row->invite_link,
                'digest_times' => $this->assistant->times($row),
                'digest_lessons' => (bool) $row->digest_lessons,
                'digest_trials' => (bool) $row->digest_trials,
                'digest_show_status' => (bool) $row->digest_show_status,
                'digest_compact' => (bool) ($row->digest_compact ?? false),
                'replies_enabled' => (bool) $row->replies_enabled,
                'is_active' => (bool) $row->is_active,
            ],
            'timezone' => (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC'),
            'menu' => $this->report->menu(),
            'replies_per_hour' => Assistant::REPLIES_PER_HOUR,
            'messages' => $messages,
        ];
    }

    private function context(): AuthContext
    {
        $ctx = app(AuthContext::class);
        if ($ctx->academyId === null) {
            abort(403, 'Enter an academy to manage its WhatsApp assistant.');
        }

        return $ctx;
    }
}
