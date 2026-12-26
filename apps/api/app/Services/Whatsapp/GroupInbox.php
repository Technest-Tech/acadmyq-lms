<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

/**
 * The groups a read-only number is in, read like its private chats (part of `whatsapp.desks`).
 *
 * A rep's own number sits in the groups she works in: a lesson's group with the family and the
 * teacher, the desk's team group. The gateway passes on what is written there (`group.message`),
 * and it is kept here so the review ({@see DeskWatch}) can read it. Nothing is ever sent from a
 * read-only number, and nothing here answers anybody: it is storage, and who is still waiting.
 *
 * Not every group on that phone is the academy's: one is kept only once a family, a student or a
 * teacher of the academy writes in it, or when the academy registered it as one of its own. Her
 * personal groups never leave the webhook.
 *
 * In a group, "answered" means the number itself or a member of staff wrote after somebody else
 * did. A teacher counts as somebody else: what she writes in a lesson's group is the desk's to
 * act on.
 */
final class GroupInbox
{
    private const BODY_MAX = 2000;

    /** Who, by writing in a group, shows it is one of the academy's. A colleague alone does not: friends are colleagues too. */
    private const PROOF = ['GUARDIAN', 'STUDENT', 'TEACHER'];

    /**
     * One message of a group. Runs inside the academy's context. Sent twice it is kept once.
     *
     * @param  array<string, mixed>  $data  {lineId, msgId, group, groupName, fromMe, phone, name, kind, text, quoted, sentAt}
     */
    public function receive(string $academyId, array $data, ?CarbonImmutable $now = null): void
    {
        $now ??= CarbonImmutable::now();
        $lineId = (string) ($data['lineId'] ?? '');
        $waId = mb_substr((string) ($data['msgId'] ?? ''), 0, 120);
        $jid = (string) ($data['group'] ?? '');
        if (! Str::isUuid($lineId) || $waId === '' || ! str_ends_with($jid, '@g.us') || ! Desks::ready() || ! Desks::on($academyId)) {
            return;
        }
        $line = DB::table('crm_inbox_lines')->where('id', $lineId)->where('academy_id', $academyId)->whereNull('deleted_at')->first();
        if ($line === null) {
            return;
        }
        try {
            $sentAt = CarbonImmutable::parse((string) ($data['sentAt'] ?? ''));
        } catch (Throwable) {
            return;
        }
        if ($sentAt->greaterThan($now->addMinutes(5))) {
            $sentAt = $now;
        }
        $fromMe = (bool) ($data['fromMe'] ?? false);
        $digits = preg_replace('/\D+/', '', (string) ($data['phone'] ?? '')) ?? '';
        $phone = ! $fromMe && preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? '+'.$digits : null;
        $kind = in_array($data['kind'] ?? null, Inbox::KINDS, true) ? (string) $data['kind'] : 'other';
        $body = mb_substr(trim((string) ($data['text'] ?? '')), 0, self::BODY_MAX);
        $name = mb_substr(trim((string) ($data['groupName'] ?? '')), 0, 160) ?: null;
        $quoted = mb_substr(trim((string) ($data['quoted'] ?? '')), 0, 120) ?: null;

        $known = $phone !== null ? Inbox::knownAs($academyId, $phone) : null;

        DB::transaction(function () use ($academyId, $line, $jid, $name, $waId, $fromMe, $phone, $known, $kind, $body, $quoted, $sentAt, $data): void {
            DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$line->id.':group:'.$jid]);
            // The phone is a person's own: her family's and friends' groups are none of the
            // academy's business. A group is kept from the moment it shows it is the academy's —
            // one of its families, students or teachers writes in it, or it is a group the
            // academy registered itself — and nothing of it before that.
            if (! DB::table('whatsapp_group_chats')->where('line_id', $line->id)->where('jid', $jid)->exists()
                && ! in_array($known, self::PROOF, true)
                && ! DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('jid', $jid)->exists()) {
                return;
            }
            DB::table('whatsapp_group_chats')->insertOrIgnore([
                'academy_id' => $academyId, 'line_id' => $line->id, 'jid' => $jid, 'name' => $name,
                'first_at' => Inbox::ts($sentAt), 'last_at' => Inbox::ts($sentAt),
            ]);
            $chat = DB::table('whatsapp_group_chats')->where('line_id', $line->id)->where('jid', $jid)->first();

            $inserted = DB::table('whatsapp_group_messages')->insertOrIgnore([
                'academy_id' => $academyId, 'chat_id' => $chat->id, 'wa_id' => $waId, 'from_me' => $fromMe,
                'from_phone' => $phone, 'from_name' => $fromMe ? null : (mb_substr(trim((string) ($data['name'] ?? '')), 0, 120) ?: null),
                'known_as' => $known,
                'kind' => $kind, 'body' => $body !== '' ? $body : null, 'quoted_wa_id' => $quoted, 'sent_at' => Inbox::ts($sentAt),
            ]);
            if ($inserted === 0) {
                return; // the same message, sent again
            }
            self::recount((string) $chat->id, $name);
        });
    }

    /**
     * The group's times, worked out from what is stored: messages can arrive late or out of order.
     * "Ours" is the number itself or a member of staff; anybody else's message starts a wait.
     */
    public static function recount(string $chatId, ?string $name = null): void
    {
        $ours = "(from_me or known_as = 'STAFF')";
        $t = DB::table('whatsapp_group_messages')->where('chat_id', $chatId)->selectRaw("
            count(*) as n, min(sent_at) as first_at, max(sent_at) as last_at,
            max(sent_at) filter (where not {$ours}) as last_in_at,
            max(sent_at) filter (where {$ours}) as last_out_at")->first();
        // Waiting since the first of the others' messages nobody of ours has written after.
        $waiting = DB::table('whatsapp_group_messages')->where('chat_id', $chatId)->whereRaw("not {$ours}")
            ->when($t->last_out_at !== null, fn ($q) => $q->where('sent_at', '>', $t->last_out_at))->min('sent_at');
        DB::table('whatsapp_group_chats')->where('id', $chatId)->update(array_filter([
            'name' => $name,
        ], fn (?string $v): bool => $v !== null) + [
            'messages' => (int) $t->n, 'first_at' => $t->first_at, 'last_at' => $t->last_at,
            'last_in_at' => $t->last_in_at, 'last_out_at' => $t->last_out_at, 'waiting_since' => $waiting, 'updated_at' => now(),
        ]);
    }
}
