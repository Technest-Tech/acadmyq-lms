<?php

declare(strict_types=1);

namespace App\Mail;

use App\Services\Lms\LmsMail;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Address;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;

/**
 * One message of a course site, already worded ({@see LmsMail}).
 *
 * It carries its words with it and reads nothing: it is built inside the request that knows the
 * site, and sent later by a queue worker that has no tenant.
 *
 * @phpstan-type Notice array{
 *   template: string, locale: string, subject: string, heading: string, lines: list<string>,
 *   facts: list<array{0: string, 1: string}>, note: ?string,
 *   button: ?array{label: string, url: string},
 *   site: array{name: string, color: string, url: string}, from_address: ?string, reply_to: ?string
 * }
 */
final class LmsNotice extends Mailable
{
    /** @param Notice $notice */
    public function __construct(public readonly array $notice) {}

    public function envelope(): Envelope
    {
        $from = $this->notice['from_address'] ?: (string) config('mail.from.address');
        $reply = $this->notice['reply_to'] ?? null;

        return new Envelope(
            from: new Address($from, $this->notice['site']['name']),
            replyTo: $reply ? [new Address($reply, $this->notice['site']['name'])] : [],
            subject: $this->notice['subject'],
        );
    }

    public function content(): Content
    {
        return new Content(
            html: 'emails.lms.notice',
            text: 'emails.lms.notice-text',
            with: ['n' => $this->notice, 'rtl' => $this->notice['locale'] === 'ar'],
        );
    }
}
