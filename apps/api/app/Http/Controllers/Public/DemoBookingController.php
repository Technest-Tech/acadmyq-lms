<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Http\Controllers\Controller;
use App\Services\DemoBookings;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The visitor's private booking link. It shows the booking and lets them move or cancel it, and says
 * nothing about who made it: a forwarded link gives away a time, not a name or a number.
 */
final class DemoBookingController extends Controller
{
    public function __construct(private readonly DemoBookings $bookings) {}

    public function show(string $token): JsonResponse
    {
        return $this->present($this->booking($token));
    }

    public function move(Request $request, string $token): JsonResponse
    {
        $at = (int) $request->validate(['at' => ['required', 'integer', 'multiple_of:1800']])['at'];

        return $this->present($this->bookings->move($this->booking($token)->id, $at, byOffice: false));
    }

    public function cancel(string $token): JsonResponse
    {
        return $this->present($this->bookings->cancel($this->booking($token)->id, byOffice: false));
    }

    private function booking(string $token): object
    {
        return $this->bookings->byToken($token) ?? abort(404);
    }

    private function present(object $b): JsonResponse
    {
        $at = CarbonImmutable::parse($b->starts_at);

        $now = CarbonImmutable::now()->timestamp;
        $end = $at->timestamp + DemoBookings::SLOT_SECONDS;
        $status = match (true) {
            $b->status !== 'BOOKED' => $b->status,
            $now >= $end => 'PAST',
            $now >= $at->timestamp => 'IN_PROGRESS',
            default => 'BOOKED',
        };

        return response()->json([
            'status' => $status,
            'refresh_after' => match ($status) {
                'BOOKED' => $at->timestamp - $now,
                'IN_PROGRESS' => $end - $now,
                default => null,
            },
            'at' => $at->timestamp,
            'way' => $b->way,
            'meeting_url' => in_array($status, ['BOOKED', 'IN_PROGRESS'], true) ? $b->meeting_url : null,
        ])->header('Cache-Control', 'no-store');
    }
}
