<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Services\DemoBookings;
use App\Services\Whatsapp\PlatformWhatsApp;
use App\Support\Audit;
use App\Support\AuthContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use RuntimeException;

/**
 * Super Admin → demo requests: the calls and meetings booked on the site, and the WhatsApp number that
 * confirms and reminds about them. Reading and working a booking is `platform.manage`, like the inbox
 * around it; the number itself is `automation.manage`, like every other WhatsApp number on the panel.
 */
final class DemoBookingController extends Controller
{
    public function __construct(private readonly DemoBookings $bookings, private readonly PlatformWhatsApp $whatsapp) {}

    public function index(): JsonResponse
    {
        Gate::authorize('platform.manage');

        return response()->json(['bookings' => $this->bookings->upcoming()]);
    }

    public function move(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $at = (int) $request->validate(['at' => ['required', 'integer', 'multiple_of:1800']])['at'];
        $this->bookings->move($id, $at, byOffice: true);
        $this->audit('demo_booking.moved', $id, ['at' => gmdate('c', $at)]);

        return $this->index();
    }

    public function cancel(string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $this->bookings->cancel($id, byOffice: true);
        $this->audit('demo_booking.cancelled', $id);

        return $this->index();
    }

    public function link(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        $url = $request->validate(['url' => ['present', 'nullable', 'url:https', 'max:500']])['url'];
        $this->bookings->setLink($id, $url);
        $this->audit('demo_booking.link', $id);

        return $this->index();
    }

    public function whatsapp(): JsonResponse
    {
        Gate::authorize('automation.manage');

        return response()->json($this->whatsapp->status());
    }

    public function connect(): JsonResponse
    {
        Gate::authorize('automation.manage');
        try {
            $status = $this->whatsapp->connect();
        } catch (RuntimeException) {
            return $this->unavailable();
        }
        $this->audit('platform_whatsapp.connect');

        return response()->json($status);
    }

    public function logout(): JsonResponse
    {
        Gate::authorize('automation.manage');
        if (! $this->whatsapp->logout()) {
            return $this->unavailable();
        }
        $this->audit('platform_whatsapp.logout');

        return response()->json($this->whatsapp->status());
    }

    /** Where the office hears about bookings. */
    public function notify(Request $request): JsonResponse
    {
        Gate::authorize('automation.manage');
        $typed = trim((string) ($request->validate(['phone' => ['present', 'nullable', 'string', 'max:32']])['phone'] ?? ''));
        $phone = $typed === '' ? null : DemoBookings::dial($typed);
        if ($typed !== '' && $phone === null) {
            throw ValidationException::withMessages(['phone' => 'Enter the number with its country code.']);
        }
        $this->whatsapp->setNotifyPhone($phone);
        $this->audit('platform_whatsapp.notify_phone');

        return response()->json(['notify_phone' => $phone]);
    }

    public function test(): JsonResponse
    {
        Gate::authorize('automation.manage');
        $to = $this->whatsapp->notifyPhone();
        $res = $to === null ? ['ok' => false] : $this->whatsapp->send($to, 'دي رسالة تجربة من Acadmyq. تذكيرات المواعيد هتوصلك على الرقم ده.');

        return response()->json(['sent' => $res['ok']]);
    }

    private function unavailable(): JsonResponse
    {
        return response()->json(['error' => 'gateway_unavailable', 'message' => 'The WhatsApp service is unavailable. Nothing was changed, please try again in a minute.'], 502);
    }

    /** @param array<string,mixed> $after */
    private function audit(string $action, ?string $id = null, array $after = []): void
    {
        $ctx = app(AuthContext::class);
        Audit::log($action, $id === null ? 'platform_whatsapp' : 'demo_booking', $id, null, $ctx->userId, $ctx->role, after: $after);
    }
}
