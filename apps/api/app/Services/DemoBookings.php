<?php

declare(strict_types=1);

namespace App\Services;

use App\Services\Whatsapp\PlatformWhatsApp;
use App\Support\DemoBookingMessage;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * A call or meeting booked on the site: made, moved and cancelled, with the WhatsApp messages each of
 * those owes the visitor and the office.
 *
 * Nothing here talks to WhatsApp while a visitor waits. A change writes the messages it owes, and
 * {@see sendDue()} (every minute) sends what has come due. A message still waiting when the booking
 * changes is dropped, so nobody is reminded about a time that no longer stands.
 *
 * Every instant is bound with its offset: the Postgres session runs in another zone than the app.
 */
final class DemoBookings
{
    public const SLOT_SECONDS = 1800;

    /** Failures certain not to have reached WhatsApp, so a second try cannot double the message. */
    private const RETRYABLE = '/^(gateway_unreachable|no_active_session|http_(401|409|429|503)|expired|queue_cleared)/';

    private const MAX_ATTEMPTS = 10;

    public function __construct(private readonly PlatformWhatsApp $whatsapp) {}

    /**
     * The number a message can reach, from what a visitor typed: an Egyptian mobile as people write
     * it, or any number with its country code. Null when it could be anyone's.
     */
    public static function dial(string $typed): ?string
    {
        $latin = strtr($typed, array_combine(
            ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩', '۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'],
            ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
        ));
        $digits = preg_replace('/[^0-9]/', '', $latin) ?? '';
        $international = str_starts_with(trim($latin), '+') || str_starts_with($digits, '00');
        if ($international) {
            $digits = ltrim($digits, '0');
        }
        if (preg_match('/^(?:20)?0?(1[0125][0-9]{8})$/', $digits, $m)) {
            return '+20'.$m[1];
        }

        // Without a plus, only a number too long to be a local one is taken as carrying its code.
        return ($international && preg_match('/^[1-9][0-9]{7,14}$/', $digits)) || preg_match('/^[1-9][0-9]{10,14}$/', $digits)
            ? '+'.$digits : null;
    }

    /** Take the slot and book it. Runs inside the caller's transaction, with the request it belongs to. */
    public function book(string $requestId, int $at, string $phone, string $way, string $locale): object
    {
        return PlatformWhatsApp::asPlatform(function () use ($requestId, $at, $phone, $way, $locale): object {
            // One at a time per number: otherwise one form could fill the calendar, and our number
            // could be made to keep messaging somebody.
            DB::select('select pg_advisory_xact_lock(hashtext(?))', ['demo-booking:'.$phone]);
            if (DB::table('demo_bookings')->where('phone', $phone)->where('status', 'BOOKED')->whereRaw('starts_at > now()')->exists()) {
                throw ValidationException::withMessages(['booked' => 'This number already has a booking.']);
            }
            $this->take($at);
            $id = (string) Str::uuid7();
            DB::table('demo_bookings')->insert([
                'id' => $id, 'request_id' => $requestId, 'token' => Str::random(32), 'starts_at' => gmdate('c', $at),
                'way' => $way, 'phone' => $phone, 'locale' => $locale,
            ]);
            $booking = $this->find($id);
            $this->owe($booking, 'BOOKED', visitor: true, office: true);

            return $booking;
        });
    }

    /**
     * A request that came without a time: the office is told, and the visitor knows it arrived. The
     * visitor's word goes out once a day per number, however many times the form is sent.
     */
    public function received(string $requestId): void
    {
        PlatformWhatsApp::asPlatform(function () use ($requestId): void {
            $phone = self::dial((string) DB::table('demo_requests')->where('id', $requestId)->value('phone'));
            if ($phone !== null) {
                DB::select('select pg_advisory_xact_lock(hashtext(?))', ['demo-booking:'.$phone]);
            }
            $told = $phone === null || DB::table('demo_booking_messages as m')->join('demo_requests as r', 'r.id', '=', 'm.request_id')
                ->where('m.audience', 'VISITOR')->whereRaw("m.created_at > now() - interval '1 day'")
                ->pluck('r.phone')->contains(fn ($typed) => self::dial((string) $typed) === $phone);
            foreach ($told ? ['OFFICE'] : ['VISITOR', 'OFFICE'] as $audience) {
                DB::table('demo_booking_messages')->insert([
                    'request_id' => $requestId, 'audience' => $audience, 'kind' => 'REQUEST',
                    'expires_at' => CarbonImmutable::now()->addDay()->toIso8601String(),
                ]);
            }
        });
    }

    public function byToken(string $token): ?object
    {
        return PlatformWhatsApp::asPlatform(fn () => DB::table('demo_bookings')->where('token', $token)->first());
    }

    /** Move a booking to another open time. The visitor's old time opens again; the office's does not. */
    public function move(string $id, int $at, bool $byOffice): object
    {
        return PlatformWhatsApp::asPlatform(function () use ($id, $at, $byOffice): object {
            $booking = $this->standing($id);
            if (CarbonImmutable::parse($booking->starts_at)->timestamp === $at) {
                return $booking;
            }
            $this->take($at);
            $this->release($booking, $byOffice);
            DB::table('demo_bookings')->where('id', $id)->update(['starts_at' => gmdate('c', $at), 'updated_at' => DB::raw('now()')]);
            $booking = $this->find($id);
            $this->owe($booking, 'MOVED', visitor: true, office: ! $byOffice);

            return $booking;
        });
    }

    public function cancel(string $id, bool $byOffice): object
    {
        return PlatformWhatsApp::asPlatform(function () use ($id, $byOffice): object {
            $booking = $this->standing($id);
            $this->release($booking, $byOffice);
            DB::table('demo_bookings')->where('id', $id)->update([
                'status' => 'CANCELLED', 'cancelled_by' => $byOffice ? 'OFFICE' : 'VISITOR',
                'cancelled_at' => DB::raw('now()'), 'updated_at' => DB::raw('now()'),
            ]);
            $booking = $this->find($id);
            $this->owe($booking, 'CANCELLED', visitor: true, office: ! $byOffice);

            return $booking;
        });
    }

    /** The office adds (or changes) the meeting's link, and the visitor is sent it. */
    public function setLink(string $id, ?string $url): object
    {
        return PlatformWhatsApp::asPlatform(function () use ($id, $url): object {
            $booking = $this->standing($id, allowInProgress: true);
            if ($booking->meeting_url !== $url) {
                DB::table('demo_bookings')->where('id', $id)->update(['meeting_url' => $url, 'updated_at' => DB::raw('now()')]);
                DB::table('demo_booking_messages')->where('booking_id', $id)->where('kind', 'LINK')->where('status', 'PENDING')->update(['status' => 'DROPPED']);
                $first = DB::table('demo_booking_messages')->where('booking_id', $id)->where('audience', 'VISITOR')
                    ->whereIn('kind', ['BOOKED', 'MOVED'])->where('status', 'PENDING')
                    ->whereRaw('expires_at > now()')->exists();
                // A confirmation that has not gone out yet will carry the link itself.
                if ($url !== null && ! $first) {
                    $this->message($booking, 'VISITOR', 'LINK', null, CarbonImmutable::parse($booking->starts_at)->addSeconds(self::SLOT_SECONDS));
                }
            }

            return $this->find($id);
        });
    }

    /**
     * Upcoming bookings for the office, nearest first, with how the visitor's last message went.
     *
     * @return list<object>
     */
    public function upcoming(): array
    {
        return PlatformWhatsApp::asPlatform(fn () => DB::select(<<<'SQL'
            select b.id, extract(epoch from b.starts_at)::bigint as at, b.way, b.phone, b.meeting_url,
                   r.name, r.product, r.message,
                   m.kind as message_kind, m.status as message_status, m.delivered_at is not null as message_delivered
            from demo_bookings b
            join demo_requests r on r.id = b.request_id
            left join lateral (
              select kind, status, delivered_at from demo_booking_messages
              where booking_id = b.id and audience = 'VISITOR' and status <> 'DROPPED'
                and (status <> 'PENDING' or next_attempt_at <= now())
              order by created_at desc, next_attempt_at desc limit 1
            ) m on true
            where b.status = 'BOOKED' and b.starts_at > now() - interval '30 minutes'
            order by b.starts_at
        SQL));
    }

    /** Send what has come due. Returns how many messages went out. */
    public function sendDue(): int
    {
        $notify = $this->whatsapp->notifyPhone();
        $due = PlatformWhatsApp::asPlatform(function () use ($notify) {
            DB::table('demo_booking_messages')->where('status', 'PENDING')->whereRaw('expires_at <= now()')->update(['status' => 'EXPIRED']);

            return DB::table('demo_booking_messages')->where('status', 'PENDING')->whereRaw('next_attempt_at <= now()')
                // An unconfigured office must not occupy the visitor delivery batch.
                ->when(blank($notify), fn ($query) => $query->where('audience', 'VISITOR'))
                ->orderBy('next_attempt_at')->limit(40)->get();
        });
        if ($due->isEmpty() || ! $this->whatsapp->ready()) {
            return 0;
        }

        $sent = 0;
        foreach ($due as $row) {
            $booking = $row->booking_id === null ? $this->request((string) $row->request_id)
                : PlatformWhatsApp::asPlatform(fn () => DB::table('demo_bookings as b')->join('demo_requests as r', 'r.id', '=', 'b.request_id')
                    ->where('b.id', $row->booking_id)->first(['b.*', 'r.name', 'r.product', 'r.message', 'r.phone as typed_phone']));
            $to = $row->audience === 'OFFICE' ? $notify : $booking->phone;
            if ($to === null) {
                continue; // No number for the office yet. It waits, and expires with the booking.
            }
            // Claimed before it is sent: a run that dies in between leaves it SENDING, never doubled.
            $claimed = PlatformWhatsApp::asPlatform(fn () => DB::table('demo_booking_messages')->where('id', $row->id)->where('status', 'PENDING')
                ->update(['status' => 'SENDING', 'attempts' => $row->attempts + 1]));
            if ($claimed === 0) {
                continue;
            }
            $res = $this->whatsapp->send($to, DemoBookingMessage::text($booking, $row->audience, $row->kind));
            $again = ! $res['ok'] && $row->attempts + 1 < self::MAX_ATTEMPTS && preg_match(self::RETRYABLE, (string) $res['error']) === 1;
            PlatformWhatsApp::asPlatform(fn () => DB::table('demo_booking_messages')->where('id', $row->id)->update([
                'status' => $res['ok'] ? 'SENT' : ($again ? 'PENDING' : 'FAILED'),
                'error' => $res['error'],
                'provider_message_id' => $res['message_id'],
                ...($res['ok'] ? ['sent_at' => DB::raw('now()')] : []),
                ...($again ? ['next_attempt_at' => CarbonImmutable::now()->addMinutes(min(2 ** $row->attempts, 15))->toIso8601String()] : []),
            ]));
            $sent += $res['ok'] ? 1 : 0;
        }

        return $sent;
    }

    /** What the gateway later says became of a message. */
    public function applyStatus(string $messageId, string $status, ?string $error): void
    {
        if ($messageId === '') {
            return;
        }
        PlatformWhatsApp::asPlatform(function () use ($messageId, $status, $error): void {
            $row = DB::table('demo_booking_messages')->where('provider_message_id', $messageId);
            if (in_array($status, ['DELIVERED', 'READ', 'PLAYED'], true)) {
                $row->update(['delivered_at' => DB::raw('coalesce(delivered_at, now())')]);
            } elseif ($status === 'FAILED') {
                $row->whereNull('delivered_at')->update(['status' => 'FAILED', 'error' => $error ?? 'send_failed']);
            }
        });
    }

    /** A request without a time, with the number a message can reach. */
    private function request(string $id): object
    {
        $request = PlatformWhatsApp::asPlatform(fn () => DB::table('demo_requests')->where('id', $id)->first(['name', 'phone', 'product', 'message', 'locale']));
        $request->typed_phone = $request->phone;
        $request->phone = self::dial((string) $request->phone);

        return $request;
    }

    private function find(string $id): object
    {
        return DB::table('demo_bookings')->where('id', $id)->first() ?? abort(404);
    }

    /** The booking, held for this change, if it can still be changed. */
    private function standing(string $id, bool $allowInProgress = false): object
    {
        $booking = DB::table('demo_bookings')->where('id', $id)->lockForUpdate()->first() ?? abort(404);
        $cutoff = CarbonImmutable::parse($booking->starts_at)->addSeconds($allowInProgress ? self::SLOT_SECONDS : 0);
        if ($booking->status !== 'BOOKED' || $cutoff->lessThanOrEqualTo(CarbonImmutable::now())) {
            throw ValidationException::withMessages(['booking' => 'This booking can no longer be changed.']);
        }

        return $booking;
    }

    private function take(int $at): void
    {
        if (DB::table('sales_demo_slots')->where('starts_at', gmdate('c', $at))->whereRaw('starts_at > now()')->where('booked', false)->update(['booked' => true]) === 0) {
            throw ValidationException::withMessages(['slot' => 'Slot no longer available.']);
        }
    }

    private function release(object $booking, bool $byOffice): void
    {
        $slot = DB::table('sales_demo_slots')->whereRaw('starts_at = ?::timestamptz', [$booking->starts_at]);
        $byOffice ? $slot->delete() : $slot->update(['booked' => false]);
    }

    /** Replace whatever was still waiting with what this change owes, reminders included. */
    private function owe(object $booking, string $kind, bool $visitor, bool $office): void
    {
        DB::table('demo_booking_messages')->where('booking_id', $booking->id)->where('status', 'PENDING')->update(['status' => 'DROPPED']);
        $now = CarbonImmutable::now();
        $start = CarbonImmutable::parse($booking->starts_at);
        foreach (['VISITOR' => $visitor, 'OFFICE' => $office] as $audience => $wanted) {
            if ($wanted) {
                $this->message($booking, $audience, $kind, null, $kind === 'CANCELLED' ? $now->addDay() : $start);
            }
            if ($booking->status !== 'BOOKED') {
                continue;
            }
            // A reminder right after the confirmation would only repeat it.
            if ($start->greaterThan($now->addHours(27))) {
                $this->message($booking, $audience, 'DAY_BEFORE', $start->subDay(), $start->subHours(3));
            }
            if ($start->greaterThan($now->addHours(2))) {
                $this->message($booking, $audience, 'HOUR_BEFORE', $start->subHour(), $start->subMinutes(5));
            }
        }
    }

    /** @param CarbonImmutable|null $at null sends it on the next run, by the database's own clock */
    private function message(object $booking, string $audience, string $kind, ?CarbonImmutable $at, CarbonImmutable $until): void
    {
        DB::table('demo_booking_messages')->insert([
            'booking_id' => $booking->id, 'audience' => $audience, 'kind' => $kind,
            'next_attempt_at' => $at?->toIso8601String() ?? DB::raw('now()'), 'expires_at' => $until->toIso8601String(),
        ]);
    }
}
