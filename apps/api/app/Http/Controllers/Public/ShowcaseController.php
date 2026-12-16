<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Demo\ShowcasePool;
use App\Http\Controllers\Auth\AuthController;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

/**
 * "Explore the system" on the isolated showcase deployment: signs a visitor in to an academy of their
 * own from the ready-made ones ({@see ShowcasePool}). Never builds one, and never accepts an academy
 * or a user from the request.
 */
final class ShowcaseController
{
    public function __construct(private readonly ShowcasePool $pool) {}

    /** GET /api/public/showcase/{kind} — is one waiting? What the page asks while the pool refills. */
    public function show(string $kind): JsonResponse
    {
        abort_unless(ShowcasePool::isolated(), 404);

        return response()->json(['ready' => $this->pool->waiting($kind) > 0])->header('Cache-Control', 'no-store');
    }

    /** POST /api/public/showcase — sign in, or 202 when the next one is still being made. */
    public function open(Request $request, AuthController $auth): JsonResponse
    {
        abort_unless(ShowcasePool::isolated() && $request->hasSession(), 404);
        $kind = $request->validate(['kind' => 'required|in:quran,centre'])['kind'];

        // Coming back to the same kind returns to the academy already opened, with whatever they did.
        $mine = $request->session()->get("showcase.{$kind}");
        $lead = is_string($mine) ? $this->pool->claimed($mine, $kind) : null;
        if ($lead !== null) {
            try {
                return $this->signIn($request, $auth, $lead);
            } catch (ValidationException) {
                // They changed the owner's password in there. A new academy is the way back in.
            }
        }

        $lead = $this->pool->claim($kind);
        if ($lead === null) {
            return $this->pool->full()
                ? response()->json(['message' => 'The demo is busy. Try again later.'], 503)
                : response()->json(['status' => 'preparing'], 202)->header('Cache-Control', 'no-store');
        }
        $request->session()->put("showcase.{$kind}", (string) $lead->id);

        return $this->signIn($request, $auth, $lead);
    }

    private function signIn(Request $request, AuthController $auth, object $lead): JsonResponse
    {
        $request->replace(['email' => $lead->trial_email, 'password' => $lead->trial_password]);

        return $auth->login($request);
    }
}
