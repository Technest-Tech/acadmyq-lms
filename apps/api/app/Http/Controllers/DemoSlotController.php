<?php

declare(strict_types=1);

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;

final class DemoSlotController extends Controller
{
    public function available(): JsonResponse
    {
        return $this->slots(false);
    }

    public function manage(): JsonResponse
    {
        Gate::authorize('platform.manage');

        return $this->slots(true);
    }

    public function change(Request $request): JsonResponse
    {
        Gate::authorize('platform.manage');
        $data = $request->validate(['at' => ['required', 'integer', 'gt:'.time(), 'max:'.now()->addYear()->timestamp, 'multiple_of:1800'], 'remove' => ['required', 'boolean']]);
        $at = gmdate('c', (int) $data['at']);
        $changed = $data['remove'] ? DB::table('sales_demo_slots')->where('starts_at', $at)->where('booked', false)->delete() : DB::table('sales_demo_slots')->insertOrIgnore(['starts_at' => $at]);
        if (! $changed) {
            throw ValidationException::withMessages(['at' => 'Slot unavailable.']);
        }

        return $this->slots(true);
    }

    private function slots(bool $admin): JsonResponse
    {
        $rows = DB::table('sales_demo_slots')->selectRaw('extract(epoch from starts_at)::bigint as at, booked')->where('starts_at', '>', now())->when(! $admin, fn ($q) => $q->where('booked', false))->orderBy('starts_at')->get();

        return response()->json(['slots' => $rows])->header('Cache-Control', 'no-store');
    }
}
