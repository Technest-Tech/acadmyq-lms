<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Who the team asked for money on WhatsApp, and whether it came (Ahmed, 2026-12-27: «المفروض تقرأ
 * الواتساب وتشوف الأرقام اللي ابتعتلها فواتير»). Reads the private chats on the academy's read-only
 * numbers for a payment link or payment details WE sent; a link to one of our own bills is matched to
 * that bill by its code, so "paid" is the bill's own word and not a guess from the conversation.
 *
 * READ ONLY, for the owner ({@see ChatLookups::offered()}). The code of a link, a phone number and an
 * account number never leave here. Nothing is known of a picture's content, of a call, or of what was
 * sent before the number was linked: that is said with the answer.
 */
final class PaymentAsks
{
    private const LISTED = 60;

    /** A page of ours a family pays on: one bill (`/i/`) or the family's dues (`/f/`). */
    private const OUR_LINK = '~/(i|f)/([a-z0-9_-]{10,80})~i';

    /** Somebody else's payment page. */
    private const PAY_LINK = '~(?:paypal\.(?:com|me)|xpay\.app|stripe\.com|paymob|fawry|payoneer\.com|wise\.com|revolut\.me|tap\.company|paytabs)\b~iu';

    /** Where to send the money, written in the chat. Words about a price alone do not count. */
    private const DETAILS = '~(\biban\b|\brib\b|\bbic\b|\bswift\b|paypal|payoneer|western union|insta ?pay|[اإ]نستا ?باي|فودافون كاش|vodafone cash|رقم (?:ال)?حساب|(?:ال)?حساب (?:ال)?بنك|تحويل بنك|(?:لينك|رابط|طرق|طريقة|وسائل|بيانات) (?:ال)?(?:دفع|تحويل)|account number|bank (?:account|transfer|details)|payment (?:link|details|methods?)|virement|coordonn[ée]es bancaires|(?:lien|moyens?) de paiement)~iu';

    /** They say it was sent. */
    private const SAYS_PAID = '~(حو[ّ]?ل[تن]|تم التحويل|تم الدفع|دفعت|دفعنا|سدد[تن]|\bpaid\b|payment (?:done|sent|made)|(?:i|we)(?: have|\'ve)? (?:sent|transferred)|j\'ai (?:pay[ée]|envoy[ée]|fait le virement)|c\'est pay[ée])~iu';

    /**
     * @param  ?CarbonImmutable  $from  the start of the first day, on the academy's clock; null = all that is kept
     * @param  ?CarbonImmutable  $to  the start of the day after the last one
     * @return array<string, mixed>
     */
    public static function find(string $academyId, ?CarbonImmutable $from, ?CarbonImmutable $to, ?string $desk): array
    {
        $zone = Inbox::timezone($academyId);
        // Postgres narrows to messages that could be one; the patterns above decide.
        $sent = DB::table('crm_chat_messages as m')
            ->join('crm_chats as c', 'c.id', '=', 'm.chat_id')
            ->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')
            ->where('m.academy_id', $academyId)->where('c.academy_id', $academyId)->whereNull('l.deleted_at')
            ->where('m.from_me', true)->whereNotNull('m.body')
            ->where(fn ($q) => $q->whereNull('c.known_as')->orWhereNotIn('c.known_as', ['STAFF', 'TEACHER']))
            ->when($desk !== null, fn ($q) => $q->where('l.desk', $desk))
            ->when($from !== null, fn ($q) => $q->where('m.sent_at', '>=', Inbox::ts($from)))
            ->when($to !== null, fn ($q) => $q->where('m.sent_at', '<', Inbox::ts($to)))
            ->whereRaw("m.body ~* '(/i/|/f/|https?:|www\\.|iban|rib|bic|swift|pay|union|باي|كاش|حساب|بنك|دفع|تحويل|account|bank|virement|bancaire|paiement)'")
            ->orderByDesc('m.sent_at')->limit(3000)
            ->get(['m.chat_id', 'm.body', 'm.sent_at']);

        $asks = [];
        foreach ($sent as $m) {
            $body = (string) $m->body;
            $codes = preg_match_all(self::OUR_LINK, $body, $found, PREG_SET_ORDER) > 0 ? $found : [];
            $what = match (true) {
                $codes !== [] => 'link',
                preg_match(self::PAY_LINK, $body) === 1 || preg_match(self::DETAILS, $body) === 1 => 'details',
                default => null,
            };
            if ($what === null) {
                continue;
            }
            // Newest first: the first one seen is the last one sent.
            $ask = $asks[$m->chat_id] ??= ['last' => $m, 'first_at' => $m->sent_at, 'times' => 0, 'what' => [], 'i' => [], 'f' => []];
            $ask['first_at'] = $m->sent_at;
            $ask['times']++;
            $ask['what'][$what] = true;
            foreach ($codes as [, $kind, $code]) {
                $ask[strtolower($kind)][$code] = true;
            }
            $asks[$m->chat_id] = $ask;
        }

        $chats = DB::table('crm_chats as c')->join('crm_inbox_lines as l', 'l.id', '=', 'c.line_id')->leftJoin('users as u', 'u.id', '=', 'l.user_id')
            ->where('c.academy_id', $academyId)->whereIn('c.id', array_keys($asks))
            ->get(['c.id', 'c.contact_name', 'c.contact_phone', 'c.known_as', 'c.lead_id', 'c.waiting_since', 'l.name as line_name', 'l.desk', 'u.full_name as rep'])->keyBy('id');
        $bills = self::bills($academyId, $asks);
        $leads = self::leads($academyId, $chats->pluck('lead_id')->filter()->values()->all());
        $replies = self::repliesSince($academyId, $asks);

        $day = fn (mixed $at): ?string => $at === null ? null : CarbonImmutable::parse((string) $at)->setTimezone($zone)->format('Y-m-d H:i');
        $rows = [];
        foreach ($asks as $chatId => $ask) {
            $chat = $chats[$chatId] ?? null;
            if ($chat === null) {
                continue;
            }
            $chat->source = 'CHAT';
            $mine = collect(array_keys($ask['i']))->map(fn (string $code) => $bills['i'][$code] ?? null)
                ->merge(collect(array_keys($ask['f']))->flatMap(fn (string $code) => $bills['f'][$code] ?? []))
                ->filter()->unique('id')->reject(fn (object $b): bool => $b->status === 'VOID')->values();
            $lead = $leads[(string) $chat->lead_id] ?? null;
            // The family's page with nothing left on it.
            $clear = collect(array_keys($ask['f']))->contains(fn (string $code): bool => ($bills['f'][$code] ?? null) === []);
            $owing = $mine->filter(fn (object $b): bool => (int) $b->total_minor > (int) $b->amount_paid_minor);
            $state = match (true) {
                $owing->isNotEmpty() => 'not paid',
                $mine->isNotEmpty() || $clear => 'paid',
                $lead !== null && $lead->stage === 'SUBSCRIBED' => 'paid',
                default => 'not known from the chat',
            };
            $after = $replies[$chatId] ?? null;
            $rows[] = array_filter([
                'who' => ChatLookups::name($academyId, $chat),
                'payment' => $state,
                'sent' => isset($ask['what']['link']) ? (isset($ask['what']['details']) ? 'a bill link and payment details' : 'a bill link') : 'payment details',
                'first_sent_at' => $day($ask['first_at']), 'last_sent_at' => $ask['times'] > 1 ? $day($ask['last']->sent_at) : null, 'times_sent' => $ask['times'],
                'words' => ChatLookups::words('text', (string) $ask['last']->body, 160),
                'bills' => $mine->map(fn (object $b): array => array_filter([
                    'payer' => $b->payer, 'total' => self::money($b->total_minor).' '.$b->currency,
                    'remaining' => self::money(max(0, (int) $b->total_minor - (int) $b->amount_paid_minor)).' '.$b->currency,
                    'paid_on' => $b->paid_at !== null ? substr((string) $day($b->paid_at), 0, 10) : null,
                ]))->all(),
                'trial' => $lead?->trial_status !== null ? ['on' => $day($lead->trial_at), 'status' => $lead->trial_status, 'asked_to_pay_after_it' => $lead->trial_at !== null && $ask['last']->sent_at > $lead->trial_at] : null,
                'crm_stage' => $lead?->stage,
                'customer_says_paid_at' => $day($after?->says_paid_at), 'customer_sent_a_picture_at' => $day($after?->picture_at),
                'last_reply_at' => $day($after?->last_at), 'number' => (string) $chat->line_name, 'whose_number' => $chat->rep, 'conversation_id' => (string) $chatId,
            ], fn (mixed $v): bool => $v !== null && $v !== []);
        }
        // Who still has to pay first, the longest wait at the top.
        $order = ['not paid' => 0, 'not known from the chat' => 1, 'paid' => 2];
        usort($rows, fn (array $a, array $b): int => [$order[$a['payment']], $a['first_sent_at']] <=> [$order[$b['payment']], $b['first_sent_at']]);

        return array_filter([
            'total' => count($rows),
            'count_by_payment' => array_count_values(array_column($rows, 'payment')),
            'people' => array_slice($rows, 0, self::LISTED),
            'note' => count($rows) > self::LISTED ? 'Only the first '.self::LISTED.' are listed.' : null,
            'how_to_read' => '"paid" and "not paid" come from the bill itself (or, with no bill, from the CRM saying the person subscribed). "not known from the chat": payment details were written with no link to a bill; find the person in `bills` or `leads`. A customer who says they paid, or sent a picture, after being asked may have paid with nobody recording it: say so. Whoever was asked before a number was linked (read_since) is NOT here: `bills` made by staff and `leads` waiting for payment have them.',
            'seen' => ChatLookups::coverage($academyId, $desk),
        ], fn (mixed $v): bool => $v !== null);
    }

    /**
     * The bills behind the codes in the links, by the code that was sent.
     *
     * @param  array<string, array<string, mixed>>  $asks
     * @return array{i: array<string, object>, f: array<string, list<object>>}
     */
    private static function bills(string $academyId, array $asks): array
    {
        $codes = fn (string $kind): array => array_values(array_unique(array_map('strval', array_merge([], ...array_values(array_map(fn (array $a): array => array_keys($a[$kind]), $asks))))));
        $of = fn () => DB::table('invoices as i')->leftJoin('guardians as g', 'g.id', '=', 'i.guardian_id')->leftJoin('students as s', 's.id', '=', 'i.student_id')
            ->where('i.academy_id', $academyId)
            ->select(['i.id', 'i.guardian_id', 'i.public_token', 'i.public_token_legacy', 'i.status', 'i.currency', 'i.total_minor', 'i.amount_paid_minor', 'i.paid_at', DB::raw('coalesce(g.full_name, i.payer_name, s.full_name) as payer')]);

        $out = ['i' => [], 'f' => []];
        $bills = $codes('i');
        if ($bills !== []) {
            foreach ($of()->where(fn ($q) => $q->whereIn('i.public_token', $bills)->orWhereIn('i.public_token_legacy', $bills))->get() as $b) {
                $out['i'][(string) $b->public_token] = $b;
                if ($b->public_token_legacy !== null) {
                    $out['i'][(string) $b->public_token_legacy] = $b;
                }
            }
        }
        $families = $codes('f');
        if ($families !== []) {
            $guardians = DB::table('guardians')->where('academy_id', $academyId)
                ->where(fn ($q) => $q->whereIn('pay_token', $families)->orWhereIn('pay_token_legacy', $families))->get(['id', 'pay_token', 'pay_token_legacy']);
            // The family's page shows what is owed now, so that is what the link stands for.
            $owed = $of()->whereIn('i.guardian_id', $guardians->pluck('id'))->where('i.status', '<>', 'VOID')
                ->whereColumn('i.total_minor', '>', 'i.amount_paid_minor')->get()->groupBy('guardian_id');
            foreach ($guardians as $g) {
                foreach (array_filter([$g->pay_token, $g->pay_token_legacy]) as $code) {
                    $out['f'][(string) $code] = ($owed[$g->id] ?? collect())->all();
                }
            }
        }

        return $out;
    }

    /**
     * @param  list<string>  $ids
     * @return Collection<string, object> stage, trial_status, trial_at by lead id
     */
    private static function leads(string $academyId, array $ids): Collection
    {
        $trial = fn (string $column): string => "(select tr.{$column} from trials tr where tr.lead_id = l.id and tr.deleted_at is null order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1)";

        return DB::table('crm_leads as l')->where('l.academy_id', $academyId)->whereNull('l.deleted_at')->whereIn('l.id', $ids)
            ->selectRaw('l.id, '.LeadWork::stage().' as stage, '.$trial('status').' as trial_status, '.$trial('scheduled_at_utc').' as trial_at')
            ->get()->keyBy('id');
    }

    /**
     * What the customer did since they were first asked.
     *
     * @param  array<string, array<string, mixed>>  $asks
     * @return array<string, object> last_at, says_paid_at, picture_at by chat id
     */
    private static function repliesSince(string $academyId, array $asks): array
    {
        $out = [];
        $in = DB::table('crm_chat_messages')->where('academy_id', $academyId)->whereIn('chat_id', array_keys($asks))->where('from_me', false)
            ->orderBy('sent_at')->get(['chat_id', 'kind', 'body', 'sent_at']);
        foreach ($in as $m) {
            if ($m->sent_at < $asks[$m->chat_id]['first_at']) {
                continue;
            }
            $r = $out[$m->chat_id] ??= (object) ['last_at' => null, 'says_paid_at' => null, 'picture_at' => null];
            $r->last_at = $m->sent_at;
            if (in_array($m->kind, ['image', 'document'], true)) {
                $r->picture_at = $m->sent_at;
            }
            if ($m->body !== null && preg_match(self::SAYS_PAID, (string) $m->body) === 1) {
                $r->says_paid_at = $m->sent_at;
            }
        }

        return $out;
    }

    private static function money(mixed $minor): string
    {
        return number_format(((int) $minor) / 100, 2, '.', '');
    }
}
