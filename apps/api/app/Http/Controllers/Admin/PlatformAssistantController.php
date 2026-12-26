<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\Ai\PlatformAssistant;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/**
 * POST /api/admin/assistant/ask {question, conversation_id?, deep?}: the Super Admin talks about the
 * company, the system or anything else ({@see PlatformAssistant}).
 *
 * An answer that reads through the system's code can take more than a minute, and the web server
 * drops a request that stays silent for 60 seconds. So the reply starts at once and a space is sent
 * after every step, which JSON allows before its first bracket: to the page it is one ordinary JSON
 * answer. The work therefore runs after the request's own transaction, in a tenant context of its own.
 */
final class PlatformAssistantController extends Controller
{
    public function __invoke(Request $request, PlatformAssistant $assistant): StreamedResponse
    {
        Gate::authorize('platform.manage');
        $data = $request->validate([
            'question' => ['required', 'string', 'min:2', 'max:4000'],
            'conversation_id' => ['sometimes', 'nullable', 'uuid'],
            'deep' => ['sometimes', 'boolean'],
        ]);
        $ctx = app(AuthContext::class);
        $conversationId = $data['conversation_id'] ?? null;

        return response()->stream(function () use ($assistant, $ctx, $data, $conversationId): void {
            // Longer than any other request may take; and a page closed half-way must not stop it, or
            // what the question has cost by then would never be written down.
            set_time_limit(180);
            ignore_user_abort(true);
            try {
                $said = Tenancy::withContext($ctx, fn (): array => $assistant->ask(
                    $ctx, (string) $data['question'], $conversationId, (bool) ($data['deep'] ?? false), self::stillHere(...),
                ));
            } catch (Throwable $e) {
                // The status line has already gone out: the failure is told in the answer itself.
                report($e);
                $said = ['status' => 'failed', 'answer' => null, 'conversation_id' => $conversationId];
            }
            echo json_encode($said, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
        }, 200, ['Content-Type' => 'application/json', 'Cache-Control' => 'no-store', 'X-Accel-Buffering' => 'no']);
    }

    private static function stillHere(): void
    {
        echo ' ';
        if (ob_get_level() > 0) {
            ob_flush();
        }
        flush();
    }
}
