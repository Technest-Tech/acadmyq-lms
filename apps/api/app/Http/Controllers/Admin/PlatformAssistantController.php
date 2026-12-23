<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\Ai\PlatformAssistant;
use App\Support\AuthContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;

/** POST /api/admin/assistant/ask {question, conversation_id?}: the Super Admin asks about the company ({@see PlatformAssistant}). */
final class PlatformAssistantController extends Controller
{
    public function __invoke(Request $request, PlatformAssistant $assistant): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $request->validate([
            'question' => ['required', 'string', 'min:2', 'max:1000'],
            'conversation_id' => ['sometimes', 'nullable', 'uuid'],
        ]);

        return response()->json($assistant->ask(app(AuthContext::class), (string) $data['question'], $data['conversation_id'] ?? null));
    }
}
