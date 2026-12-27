<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Services\Crm\Refused;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * What one desk's assistant passes to another's ({@see DeskAgent}), so each group hears only of its
 * own: a complaint about a lesson read on the sales number is told on the supervision group, a new
 * customer who wrote to supervision on the sales one. The assistant that receives it looks at once,
 * and says it to its own team in its own words.
 *
 * It is a row of `crm_agent_actions` (kind HANDOVER) under the desk that passed it: PENDING until the
 * other desk's assistant was shown it. Nothing is written to a customer and no record changes.
 * Runs inside the academy's context.
 */
final class Handovers
{
    public const KIND = 'HANDOVER';

    private const TEXT_MAX = 500;

    /** One desk passes at most this many a day, and the same thing to the same desk once a day. */
    private const A_DAY = 10;

    /** An amount of money, in the words and signs the desks write it with. */
    public const MONEY = '/\d[\d.,٠-٩]*\s*(جنيه|جنيهات|ج\.?م|ريال|درهم|دينار|يورو|دولار|باوند|€|\$|£|EGP|SAR|AED|KWD|QAR|EUR|USD|GBP|CAD|AUD)|[€$£]\s*\d/iu';

    /** What each desk deals with, in the words of the assistants' brief. */
    private const DOES = [
        Desks::SALES => 'somebody new who wants to start lessons, or asks about prices and a trial',
        Desks::SUPERVISION => 'lessons already running: a complaint about a lesson or a teacher, a teacher who did not come, a lesson to move or cancel',
        Desks::PAYMENTS => 'money of a family we already have: a question or an objection about a bill, a transfer somebody says they made',
    ];

    /**
     * The other assistants that can be handed something now: on, with a group to talk to.
     *
     * @return array<string, array{desk: string, scope: string, name: string, does: string, live: bool}> by the name the model calls it
     */
    public static function desks(string $academyId, string $desk, string $scope): array
    {
        $out = [];
        foreach (Desks::DESKS as $other) {
            foreach (DeskAgent::scopes($academyId, $other) as $part) {
                if ($other === $desk && $part === $scope) {
                    continue;
                }
                $state = DeskAgent::state($academyId, $other, $part);
                if ($state === null || $state['blocked'] !== null) {
                    continue;
                }
                $out[$other.($part !== '' ? ':'.$part : '')] = [
                    'desk' => $other, 'scope' => $part,
                    'name' => Desks::label($other).($state['label'] !== null ? ' · '.$state['label'] : ''),
                    'does' => self::DOES[$other].($state['label'] !== null ? ' ('.$state['label'].')' : ''),
                    // In a trial run it is shown the matter, and tells nobody.
                    'live' => $state['mode'] === 'LIVE',
                ];
            }
        }

        return $out;
    }

    /** The lines that tell an assistant whom it can hand something to. @return list<string> */
    public static function offer(string $academyId, string $desk, string $scope): array
    {
        $desks = self::desks($academyId, $desk, $scope);

        return $desks === [] ? [] : [
            'OTHER DESKS YOU CAN HAND SOMETHING TO (hand_over):',
            ...array_map(fn (string $key, array $d): string => "- {$key} = {$d['name']}: {$d['does']}".($d['live'] ? '' : ' [ON TRIAL: it writes nothing on its group yet]'), array_keys($desks), array_values($desks)),
            '',
        ];
    }

    /** @return array<string, mixed> the tool as the model is given it; which desks there are is in the brief */
    public static function tool(): array
    {
        return [
            'name' => 'hand_over',
            'description' => 'Pass something that is another desk\'s work to that desk\'s assistant, who tells its own team. Use it instead of raising the matter on your own group. Only for the desks listed under OTHER DESKS YOU CAN HAND SOMETHING TO.',
            'inputSchema' => ['type' => 'object', 'properties' => [
                'to' => ['type' => 'string', 'description' => 'The desk, exactly as listed: SUPERVISION, PAYMENTS, SALES…'],
                'who' => ['type' => 'string', 'description' => 'The name of the person it is about.'],
                'about' => ['type' => 'string', 'description' => 'The handle it is about, from your list, when it has one.'],
                'text' => ['type' => 'string', 'description' => 'What that desk needs to know, in one or two short lines of the team\'s language: who, what they said, on which number, what is needed. No phone number, no link. Never an amount of money to SUPERVISION.'],
                'why' => ['type' => 'string', 'description' => 'One line in Arabic for the owner\'s log.'],
            ], 'required' => ['to', 'who', 'text', 'why']],
        ];
    }

    /**
     * An assistant's own handover, checked. In a dry run it is only written in its log.
     *
     * @param  array<string, mixed>  $in  the tool's input
     * @param  array{desk: string, scope: string, mode: string}  $state
     * @param  ?string  $key  what it is about, so the same thing is not passed twice
     * @param  ?string  $leadId  the lead it is about, when it is one
     */
    public static function fromTool(string $academyId, string $runId, array $state, array $in, ?string $key, ?string $leadId, CarbonImmutable $now): string
    {
        $to = self::desks($academyId, $state['desk'], $state['scope'])[(string) ($in['to'] ?? '')]
            ?? throw new Refused('That desk has no assistant to hand it to now. If it matters, tell your own group in one line who should look at it.');
        $who = mb_substr(trim((string) ($in['who'] ?? '')), 0, 120);
        $text = trim((string) ($in['text'] ?? ''));
        if ($text === '' || $who === '') {
            throw new Refused('Say who it is about and what is needed.');
        }
        if (mb_strlen($text) > self::TEXT_MAX) {
            throw new Refused('Too long: keep it under '.self::TEXT_MAX.' characters.');
        }
        if (ChatLookups::scrub($text) !== $text) {
            throw new Refused('No phone numbers, account numbers or links. Say the name instead.');
        }
        if ($to['desk'] === Desks::SUPERVISION && preg_match(self::MONEY, $text) === 1) {
            throw new Refused('The supervision team is not told amounts of money. Leave the amount out, or hand it to PAYMENTS.');
        }
        $key ??= 'name:'.mb_strtolower($who);
        if (! self::write($academyId, $runId, $state, $to, $key, $who, $text, mb_substr(trim((string) ($in['why'] ?? '')), 0, 500) ?: null, $leadId, $now)) {
            throw new Refused('You already handed that to them today, or you have handed over as many things as you may today.');
        }

        return match (true) {
            $state['mode'] !== 'LIVE' => 'ok (dry run: logged, not handed over)',
            $to['live'] => 'handed over: they will tell their own team. Do not raise it on your group.',
            default => 'noted for them, but that desk\'s assistant is on trial and writes nothing on its group yet: nobody has been told. If somebody has to act on it, say so once on your own group, in one line without the details: who should look at it.',
        };
    }

    /**
     * Something the quick reading of a sales conversation says is about lessons a family already
     * takes: told to the supervision desk's assistant when it is on, else left alone.
     */
    public static function fromReading(string $academyId, object $chat, string $who, string $text, CarbonImmutable $now): bool
    {
        if (! DeskAgent::scoped()) {
            return false;
        }
        $to = self::desks($academyId, Desks::SALES, '')[Desks::SUPERVISION] ?? null;
        $text = trim((string) preg_replace(self::MONEY, '…', ChatLookups::scrub($text)));

        return $to !== null && $text !== ''
            && self::write($academyId, null, ['desk' => Desks::SALES, 'scope' => '', 'mode' => 'LIVE'], $to, 'chat:'.$chat->id, $who, mb_substr($text, 0, self::TEXT_MAX),
                'قراءة محادثة على رقم المبيعات', null, $now);
    }

    /**
     * @param  array{desk: string, scope: string, mode: string}  $from
     * @param  array{desk: string, scope: string, name: string}  $to
     */
    private static function write(string $academyId, ?string $runId, array $from, array $to, string $key, string $who, string $text, ?string $why, ?string $leadId, CarbonImmutable $now): bool
    {
        $day = DeskAgent::rows('crm_agent_actions', $academyId, $from['desk'], $from['scope'])->where('kind', self::KIND)
            ->where('created_at', '>=', Inbox::ts($now->subDay()))->get(['payload'])->map(fn (object $a): array => json_decode((string) $a->payload, true) ?: []);
        if ($day->count() >= self::A_DAY || $day->contains(fn (array $p): bool => ($p['key'] ?? null) === $key && ($p['to'] ?? null) === $to['desk'] && ($p['to_scope'] ?? '') === $to['scope'])) {
            return false;
        }
        DB::table('crm_agent_actions')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'desk' => $from['desk'], 'scope' => $from['scope'], 'run_id' => $runId, 'kind' => self::KIND,
            'status' => $from['mode'] === 'LIVE' ? 'PENDING' : 'DRY', 'lead_ids' => json_encode($leadId !== null ? [$leadId] : []), 'user_ids' => '[]',
            'payload' => json_encode(['to' => $to['desk'], 'to_scope' => $to['scope'], 'to_name' => $to['name'], 'key' => $key, 'who' => $who]),
            'text' => $text, 'reason' => $why, 'created_at' => Inbox::ts($now),
        ]);

        return true;
    }

    /**
     * What waits for this assistant to be shown it, oldest first.
     *
     * @return Collection<int, object>
     */
    public static function waiting(string $academyId, string $desk, string $scope): Collection
    {
        if (! DeskAgent::scoped()) {
            return collect();
        }

        return DB::table('crm_agent_actions')->where('academy_id', $academyId)->where('kind', self::KIND)->where('status', 'PENDING')
            ->whereRaw("payload->>'to' = ? and coalesce(payload->>'to_scope', '') = ?", [$desk, $scope])
            ->orderBy('created_at')->orderBy('id')->limit(10)->get()
            ->each(function (object $h): void {
                $payload = json_decode((string) $h->payload, true) ?: [];
                $h->who = (string) ($payload['who'] ?? '');
                $h->from_name = Desks::label((string) $h->desk);
            });
    }

    /** They were shown to the desk they were passed to. @param list<string> $ids */
    public static function shown(string $academyId, array $ids, CarbonImmutable $now): void
    {
        if ($ids !== []) {
            DB::table('crm_agent_actions')->where('academy_id', $academyId)->whereIn('id', $ids)->where('status', 'PENDING')
                ->update(['status' => 'DONE', 'decided_at' => Inbox::ts($now)]);
        }
    }
}
