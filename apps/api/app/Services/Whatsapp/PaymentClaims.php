<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Services\Crm\Inbox;
use App\Services\Ledger;
use App\Support\AcademyUrl;
use App\Support\Audit;
use App\Support\LeadTimeline;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

/**
 * تحويلات الواتساب (part of `whatsapp.desks`, the payments desk's own switch, Ahmed 2026-12-26):
 * a customer who pays sends the transfer's screenshot on WhatsApp, to sales when new or to
 * supervision when already a family. The read numbers see it; this class turns it into money on
 * the books, or into a question for the payments desk.
 *
 *   1. {@see notice()} — as each message of a read number arrives: is this one worth a look? A
 *      word about paying, or a picture from somebody who owes. That opens a claim, one per
 *      conversation while it is being worked out.
 *   2. {@see process()} — once the conversation has been quiet for a minute: the pictures are
 *      fetched from the gateway, {@see PaymentReader} reads them, and the rules below decide.
 *   3. The bill is marked paid ONLY when nothing is left to judgement: a clear receipt of a
 *      completed payment, dated in the last days, not seen before, from a number the academy knows, for an amount that is
 *      exactly what one of that family's bills still owes (or exactly all they owe). The method
 *      on the receipt (InstaPay, a wallet, a bank transfer…) is written with it, and the picture
 *      is kept as the bill's proof.
 *   4. Anything else is a question for people: the payments desk's destinations are told who
 *      sent what and why it was not recorded, and the claim waits on the desks screen until
 *      somebody records it or says it is done.
 *
 * A new customer on the sales number has no bill yet: their receipt always goes to the desk, with
 * a note on the lead. Nothing is ever sent to the customer.
 */
final class PaymentClaims
{
    public const DEFAULTS = ['enabled' => false, 'mode' => 'AUTO'];

    /** AUTO: record when certain, ask otherwise. ASK: never record, always ask. */
    public const MODES = ['AUTO', 'ASK'];

    /** Why a claim was left to a person. */
    public const REASONS = [
        'ASK', 'UNCLEAR', 'NO_RECEIPT', 'UNREADABLE', 'NOT_READ', 'OLD_RECEIPT', 'UNKNOWN_PAYER', 'NEW_CLIENT',
        'NO_BILL', 'AMOUNT_MISMATCH', 'SEVERAL_BILLS', 'RECORD_FAILED', 'NO_DATE',
    ];

    private const OPEN = ['OPEN', 'CLOSED', 'PARTIALLY_PAID'];

    /** A conversation is read once nobody has written in it for this long. */
    private const QUIET_SECONDS = 45;

    /** …or after this long whatever happens, so a chatty customer is not kept waiting. */
    private const LATEST_SECONDS = 300;

    private const PER_SWEEP = 5;

    /** Tries at a reading that could not be had (model down, month spent) before a person is asked. */
    private const TRIES = 5;

    /** Pictures of one claim that are fetched and shown to the model. */
    private const PICTURES = 3;

    /** Pictures with no word about money, from one conversation in one day, that are looked at. */
    private const SILENT_PICTURES_A_DAY = 3;

    /** A receipt older than this many days is not recorded without a person. */
    private const FRESH_DAYS = 10;

    /** Words that say "I have paid": a message with one is looked at by itself. */
    private const PAID_WORDS = '/(تحويل|حو[ّ]?ل[تن]|حولنا|دفعت|دفعنا|تم الدفع|سدد[تن]|[اإ]يصال|الوصل|transferred|transfer|paid|receipt)/iu';

    /** Words that are about money at all: a picture sent while these are in the air is looked at. */
    private const MONEY_WORDS = '/(تحويل|حو[ّ]?ل|دفع|سدد|[اإ]يصال|الوصل|[اإ]نستا|insta ?pay|فودافون|كاش|محفظ|المبلغ|الفلوس|المصاريف|الاشتراك|الباقة|فاتور|transfer|paid|pay|receipt|invoice|paypal)/iu';

    private const LEDGER_METHOD = [
        'INSTAPAY' => 'INSTAPAY', 'WALLET' => 'WALLET', 'BANK_TRANSFER' => 'BANK_TRANSFER', 'CARD' => 'CARD', 'CASH' => 'CASH',
    ];

    private const CLASSIC_METHOD = ['INSTAPAY' => 'BANK_TRANSFER', 'BANK_TRANSFER' => 'BANK_TRANSFER', 'CASH' => 'CASH'];

    private const METHOD_LABEL = [
        'INSTAPAY' => 'إنستاباي', 'WALLET' => 'محفظة', 'BANK_TRANSFER' => 'تحويل بنكي', 'PAYPAL' => 'PayPal',
        'CARD' => 'بطاقة', 'CASH' => 'نقدًا', 'OTHER' => 'طريقة أخرى', 'UNKNOWN' => 'الطريقة غير واضحة',
    ];

    private const REASON_LABEL = [
        'ASK' => 'التسجيل التلقائي موقوف',
        'UNCLEAR' => 'الإيصال غير واضح أو المبلغ لم يُقرأ بيقين',
        'NO_RECEIPT' => 'العميل قال إنه دفع ولم يرسل إيصالًا',
        'UNREADABLE' => 'تعذّر فتح الصورة',
        'NOT_READ' => 'تعذّرت القراءة الآلية الآن',
        'OLD_RECEIPT' => 'تاريخ الإيصال قديم',
        'NO_DATE' => 'الإيصال بلا تاريخ مقروء',
        'UNKNOWN_PAYER' => 'الرقم غير مسجَّل عند الأكاديمية',
        'NEW_CLIENT' => 'عميل جديد لم تُنشأ له فاتورة بعد',
        'NO_BILL' => 'لا توجد فاتورة مفتوحة على هذا العميل بهذه العملة',
        'AMOUNT_MISMATCH' => 'المبلغ لا يطابق أي فاتورة مفتوحة',
        'SEVERAL_BILLS' => 'أكثر من فاتورة بنفس المبلغ',
        'RECORD_FAILED' => 'تعذّر التسجيل التلقائي',
    ];

    public function __construct(
        private readonly GatewayAdminClient $gateway,
        private readonly PaymentReader $reader,
        private readonly WhatsAppSender $sender,
        private readonly WasenderClient $client,
    ) {}

    // ── the switch ───────────────────────────────────────────────────────────

    /** @return array{enabled: bool, mode: string} */
    public static function options(mixed $raw): array
    {
        $raw = is_array($raw) ? $raw : [];

        return [
            'enabled' => (bool) ($raw['enabled'] ?? self::DEFAULTS['enabled']),
            'mode' => in_array($raw['mode'] ?? null, self::MODES, true) ? (string) $raw['mode'] : self::DEFAULTS['mode'],
        ];
    }

    /**
     * The payments desk's choices when it watches the read numbers for payments, else null.
     *
     * @return ?array{enabled: bool, mode: string}
     */
    public static function watching(string $academyId): ?array
    {
        if (! Desks::ready()) {
            return null;
        }
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', Desks::PAYMENTS)->value('options');
        $options = self::options(is_string($raw) ? (json_decode($raw, true)['payments'] ?? null) : null);

        return $options['enabled'] && Desks::on($academyId) ? $options : null;
    }

    // ── 1. as a message arrives ──────────────────────────────────────────────

    /**
     * A customer's message on a read number: open a claim when it may be a payment, or add it to
     * the one this conversation already has. Runs inside the message's own transaction; it only
     * writes a row — the reading happens later, off the webhook.
     */
    public static function notice(string $academyId, object $line, object $chat, string $waId, string $kind, ?string $body, bool $hasMedia, CarbonImmutable $sentAt, CarbonImmutable $now): void
    {
        if (! in_array($kind, ['text', 'image', 'document'], true) || in_array($chat->known_as, ['STAFF', 'TEACHER'], true)) {
            return;
        }
        // What WhatsApp replays after a number was offline for long is history, not a payment today.
        if ($sentAt->lessThan($now->subHours(6)) || self::watching($academyId) === null) {
            return;
        }
        $says = $body !== null && preg_match(self::PAID_WORDS, $body) === 1;
        $entry = ['id' => $waId, 'kind' => $kind, 'media' => $kind === 'image' && $hasMedia, 'says' => $says, 'at' => Inbox::ts($sentAt)];
        $pending = DB::table('whatsapp_payment_claims')->where('chat_id', $chat->id)->where('status', 'PENDING')->first();
        if ($pending !== null) {
            $ids = json_decode((string) $pending->wa_ids, true) ?: [];
            if (! in_array($waId, array_column($ids, 'id'), true)) {
                $ids[] = $entry;
                DB::table('whatsapp_payment_claims')->where('id', $pending->id)->update([
                    'wa_ids' => json_encode(array_slice($ids, -12)), 'last_at' => Inbox::ts($sentAt), 'updated_at' => DB::raw('now()'),
                ]);
            }

            return;
        }

        $payer = self::payer($academyId, $chat);
        if (! $says) {
            // A picture with no word about money: looked at only when money is being talked about
            // here, or this is somebody who owes — and not every homework photo of the day.
            if ($kind !== 'image' || ! (self::talkedOfMoney((string) $chat->id, $sentAt) || self::owes($academyId, $payer))) {
                return;
            }
            $silent = DB::table('whatsapp_payment_claims')->where('chat_id', $chat->id)->where('status', 'IGNORED')
                ->where('last_at', '>=', Inbox::ts($sentAt->subDay()))->count();
            if ($silent >= self::SILENT_PICTURES_A_DAY) {
                return;
            }
        }
        DB::table('whatsapp_payment_claims')->insert([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'chat_id' => $chat->id, 'line_id' => $line->id,
            'desk' => Inbox::deskOf($line), 'contact_name' => $chat->contact_name, 'contact_phone' => $chat->contact_phone,
            'guardian_id' => $payer['guardians'][0] ?? null, 'student_id' => $payer['guardians'] === [] ? ($payer['students'][0] ?? null) : null,
            'lead_id' => $payer['lead']?->id, 'status' => 'PENDING', 'wa_ids' => json_encode([$entry]),
            'first_at' => Inbox::ts($sentAt), 'last_at' => Inbox::ts($sentAt),
        ]);
    }

    // ── 2. off the webhook ───────────────────────────────────────────────────

    /**
     * The claims to work out now. Runs inside the academy's context.
     *
     * @return list<string>
     */
    public function due(string $academyId, CarbonImmutable $now): array
    {
        if (self::watching($academyId) === null) {
            return [];
        }

        return DB::table('whatsapp_payment_claims')->where('academy_id', $academyId)->where('status', 'PENDING')
            ->where(fn ($q) => $q->where('last_at', '<=', Inbox::ts($now->subSeconds(self::QUIET_SECONDS)))
                ->orWhere('first_at', '<=', Inbox::ts($now->subSeconds(self::LATEST_SECONDS))))
            ->orderBy('first_at')->limit(self::PER_SWEEP)->pluck('id')->map(fn ($id): string => (string) $id)->all();
    }

    /**
     * Work one claim out: read it, then record it or ask. Runs inside the academy's context.
     *
     * @return 'recorded'|'review'|'ignored'|'waiting'
     */
    public function process(string $academyId, string $claimId, CarbonImmutable $now): string
    {
        // Held for the whole reading: a second sweep that overlaps this one passes it by.
        $claim = DB::table('whatsapp_payment_claims')->where('id', $claimId)->where('academy_id', $academyId)->where('status', 'PENDING')
            ->lock('for update skip locked')->first();
        $options = self::watching($academyId);
        if ($claim === null || $options === null) {
            return 'waiting';
        }
        $chat = $claim->chat_id !== null ? DB::table('crm_chats')->where('id', $claim->chat_id)->first() : null;
        $line = $claim->line_id !== null ? DB::table('crm_inbox_lines')->where('id', $claim->line_id)->first() : null;
        if ($chat === null || $line === null) {
            return $this->close($claim, 'IGNORED', null, $now); // the number was removed meanwhile
        }

        $entries = collect(json_decode((string) $claim->wa_ids, true) ?: []);
        $said = $entries->contains(fn (array $e): bool => (bool) ($e['says'] ?? false));
        $wanted = $entries->filter(fn (array $e): bool => (bool) ($e['media'] ?? false))->pluck('id')->take(-self::PICTURES)->values();
        $pictures = [];
        foreach ($wanted as $waId) {
            $file = $line->wa_session_id !== null ? $this->gateway->media((string) $line->wa_session_id, (string) $waId) : null;
            if ($file !== null) {
                $pictures[(string) $waId] = $file;
            }
        }
        $missing = $wanted->count() - count($pictures);

        $messages = DB::table('crm_chat_messages')->where('chat_id', $chat->id)
            ->orderByDesc('sent_at')->orderByDesc('id')->limit(20)->get(['wa_id', 'from_me', 'kind', 'body', 'sent_at'])->reverse()->values();
        $reading = $this->reader->read($academyId, $messages, $pictures, $now);
        if ($reading === 'unavailable') {
            if ((int) $claim->attempts + 1 < self::TRIES) {
                DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update(['attempts' => DB::raw('attempts + 1'), 'updated_at' => DB::raw('now()')]);

                return 'waiting';
            }

            // A picture nobody could read is a question only when money was mentioned.
            return $said ? $this->ask($academyId, $claim, 'NOT_READ', $now) : $this->close($claim, 'IGNORED', null, $now);
        }

        if ($reading['verdict'] === 'NOT_PAYMENT') {
            return $said && $missing > 0 ? $this->ask($academyId, $claim, 'UNREADABLE', $now) : $this->close($claim, 'IGNORED', null, $now);
        }

        // Keep what was read, and the receipt itself.
        $proof = $reading['picture'] !== null ? ($pictures[$reading['picture']] ?? null) : null;
        $hash = $proof !== null ? hash('sha256', $proof['bytes']) : null;
        $path = null;
        if ($proof !== null) {
            $path = "whatsapp-payment-claims/{$academyId}/{$claim->id}.".self::extension($proof['mime']);
            Storage::disk('local')->put($path, $proof['bytes']);
        }
        $facts = [
            'amount_minor' => $reading['amount_minor'], 'currency' => $reading['currency'], 'method' => $reading['method'],
            'reference' => $reading['reference'], 'paid_on' => $reading['paid_on'], 'note' => $reading['note'],
            'proof_path' => $path, 'proof_hash' => $hash,
        ];
        // The same receipt again — sent to a second number, or twice — is the same payment.
        if ($this->seenBefore($academyId, (string) $claim->id, $hash, $reading['reference'], $reading['amount_minor'])) {
            DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update($facts);

            return $this->close($claim, 'IGNORED', 'DUPLICATE', $now);
        }
        DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update($facts + ['updated_at' => DB::raw('now()')]);
        $claim = DB::table('whatsapp_payment_claims')->where('id', $claim->id)->first();

        $payer = self::payer($academyId, $chat);
        $reason = match (true) {
            $reading['verdict'] === 'SAYS_PAID' => $missing > 0 ? 'UNREADABLE' : 'NO_RECEIPT',
            ! $reading['clear'] || $reading['amount_minor'] === null || $reading['currency'] === null => 'UNCLEAR',
            // A cropped or forwarded picture of an old transfer is the usual receipt without a date.
            $reading['paid_on'] === null => 'NO_DATE',
            $reading['paid_on'] < Inbox::clock($academyId, $now)->subDays(self::FRESH_DAYS)->toDateString() => 'OLD_RECEIPT',
            $payer['guardians'] === [] && $payer['students'] === [] => $payer['lead'] !== null ? 'NEW_CLIENT' : 'UNKNOWN_PAYER',
            $options['mode'] === 'ASK' => 'ASK',
            default => null,
        };
        if ($reason !== null) {
            return $this->ask($academyId, $claim, $reason, $now, $payer);
        }

        $bills = self::openBills($academyId, $payer, (string) $reading['currency']);
        $amount = (int) $reading['amount_minor'];
        $exact = $bills->filter(fn (object $b): bool => (int) $b->remaining_minor === $amount)->values();
        $pay = match (true) {
            $exact->count() === 1 => $exact,
            $exact->count() > 1 => 'SEVERAL_BILLS',
            $bills->isEmpty() => 'NO_BILL',
            $bills->count() > 1 && (int) $bills->sum('remaining_minor') === $amount => $bills,
            default => 'AMOUNT_MISMATCH',
        };
        if (is_string($pay)) {
            return $this->ask($academyId, $claim, $pay, $now, $payer);
        }

        try {
            DB::transaction(function () use ($academyId, $claim, $pay): void {
                foreach ($pay as $bill) {
                    $this->settle($academyId, (string) $bill->id, (int) $bill->remaining_minor, $claim, null, 'SYSTEM');
                }
            });
        } catch (Throwable $e) {
            Log::error('wa payments: recording failed', ['academy' => $academyId, 'claim' => $claim->id, 'err' => $e->getMessage()]);

            return $this->ask($academyId, $claim, 'RECORD_FAILED', $now, $payer);
        }
        DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update([
            'status' => 'RECORDED', 'reason' => null, 'invoice_ids' => json_encode($pay->pluck('id')->all()),
            'resolved_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()'),
        ]);
        $this->tell($academyId, DB::table('whatsapp_payment_claims')->where('id', $claim->id)->first(), $now);

        return 'recorded';
    }

    /**
     * Claims left to a person whose family has paid since, some other way: the desk recorded it
     * from the accounts pages, or the family used the payment link. Nothing is left to ask.
     */
    public function closePaidElsewhere(string $academyId, CarbonImmutable $now): int
    {
        $closed = 0;
        $open = DB::table('whatsapp_payment_claims')->where('academy_id', $academyId)->where('status', 'REVIEW')
            ->where(fn ($q) => $q->whereNotNull('guardian_id')->orWhereNotNull('student_id'))->limit(100)->get();
        foreach ($open as $claim) {
            $students = $claim->guardian_id !== null
                ? DB::table('students')->where('guardian_id', $claim->guardian_id)->pluck('id')->all()
                : [(string) $claim->student_id];
            $paid = DB::table('invoice_payment_events as e')->join('invoices as i', 'i.id', '=', 'e.invoice_id')
                ->where('e.academy_id', $academyId)->where('e.occurred_at', '>', $claim->created_at)
                ->where(fn ($q) => $q->whereIn('i.student_id', $students)
                    ->when($claim->guardian_id !== null, fn ($g) => $g->orWhere('i.guardian_id', $claim->guardian_id)))
                ->exists();
            if ($paid) {
                DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update([
                    'status' => 'DONE', 'reason' => 'PAID_ELSEWHERE', 'resolved_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()'),
                ]);
                $closed++;
            }
        }

        return $closed;
    }

    // ── 3. a person's answer ─────────────────────────────────────────────────

    /**
     * Record a waiting claim on the bill a person chose: the receipt's amount when it was read,
     * else what the bill still owes; never more than it owes.
     */
    public function recordOn(string $academyId, string $claimId, string $invoiceId, ?int $amountMinor, ?string $userId, ?string $role, CarbonImmutable $now): object
    {
        $claim = DB::table('whatsapp_payment_claims')->where('id', $claimId)->where('academy_id', $academyId)->where('status', 'REVIEW')->lockForUpdate()->first();
        abort_if($claim === null, 404);
        $bill = self::billsQuery($academyId)->where('inv.id', $invoiceId)->first();
        abort_if($bill === null, 422, 'BILL_NOT_OPEN');
        $amount = min((int) $bill->remaining_minor, $amountMinor ?? ((int) ($claim->amount_minor ?? 0) ?: (int) $bill->remaining_minor));
        abort_if($amount <= 0, 422, 'BILL_NOT_OPEN');

        $this->settle($academyId, $invoiceId, $amount, $claim, $userId, $role ?? 'SYSTEM');
        DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update([
            'status' => 'RECORDED', 'invoice_ids' => json_encode([$invoiceId]), 'amount_minor' => $amount, 'currency' => $bill->currency,
            'resolved_by' => $userId, 'resolved_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()'),
        ]);

        return DB::table('whatsapp_payment_claims')->where('id', $claim->id)->first();
    }

    /** "Recorded by hand already" or "not a payment": the claim stops waiting. */
    public function dismiss(string $academyId, string $claimId, bool $done, ?string $userId, CarbonImmutable $now): void
    {
        $changed = DB::table('whatsapp_payment_claims')->where('id', $claimId)->where('academy_id', $academyId)->where('status', 'REVIEW')->update([
            'status' => $done ? 'DONE' : 'DISMISSED', 'resolved_by' => $userId, 'resolved_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()'),
        ]);
        abort_if($changed === 0, 404);
    }

    // ── who paid, and what they owe ──────────────────────────────────────────

    /**
     * Whose number this is on the academy's books: the families and students under it, and the
     * lead when the conversation is a sales one.
     *
     * @return array{guardians: list<string>, students: list<string>, lead: ?object}
     */
    public static function payer(string $academyId, object $chat): array
    {
        $lead = $chat->lead_id !== null
            ? DB::table('crm_leads')->where('id', $chat->lead_id)->whereNull('deleted_at')->first(['id', 'full_name', 'converted_student_id', 'payment_state', 'quote_minor', 'quote_currency'])
            : null;
        $phone = $chat->contact_phone;
        $byPhone = fn (string $table): array => $phone === null ? [] : DB::table($table)->where('academy_id', $academyId)->whereNull('deleted_at')
            ->where(fn ($q) => $q->where('whatsapp_phone', $phone)->orWhere('secondary_phone', $phone))
            ->pluck('id')->map(fn ($id): string => (string) $id)->all();
        $guardians = $byPhone('guardians');
        $students = $byPhone('students');
        if ($lead?->converted_student_id !== null) {
            $students[] = (string) $lead->converted_student_id;
        }
        // A student who writes from their own number pays their family's bills too.
        if ($students !== []) {
            $guardians = [...$guardians, ...DB::table('students')->whereIn('id', $students)->whereNotNull('guardian_id')->pluck('guardian_id')->map(fn ($id): string => (string) $id)->all()];
        }
        if ($guardians !== []) {
            $students = [...$students, ...DB::table('students')->where('academy_id', $academyId)->whereNull('deleted_at')->whereIn('guardian_id', $guardians)->pluck('id')->map(fn ($id): string => (string) $id)->all()];
        }

        return ['guardians' => array_values(array_unique($guardians)), 'students' => array_values(array_unique($students)), 'lead' => $lead];
    }

    /**
     * What the payer still owes in one currency, oldest first.
     *
     * @param  array{guardians: list<string>, students: list<string>, lead: ?object}  $payer
     * @return Collection<int, object>
     */
    public static function openBills(string $academyId, array $payer, ?string $currency = null): Collection
    {
        if ($payer['guardians'] === [] && $payer['students'] === []) {
            return collect();
        }

        return self::billsQuery($academyId)
            ->where(fn ($q) => $q->whereIn('inv.guardian_id', $payer['guardians'])->orWhereIn('inv.student_id', $payer['students']))
            ->when($currency !== null, fn ($q) => $q->where('inv.currency', $currency))
            ->orderBy('inv.created_at')->limit(30)->get();
    }

    private static function billsQuery(string $academyId): \Illuminate\Database\Query\Builder
    {
        return DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')
            ->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->where('inv.academy_id', $academyId)->whereIn('inv.status', self::OPEN)
            ->whereRaw('inv.total_minor - inv.amount_paid_minor > 0')
            ->select([
                'inv.id', 'inv.currency', 'inv.total_minor', 'inv.amount_paid_minor', 'inv.period_year', 'inv.period_month', 'inv.due_on',
                DB::raw('inv.total_minor - inv.amount_paid_minor as remaining_minor'),
                DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'),
            ]);
    }

    /** @param array{guardians: list<string>, students: list<string>, lead: ?object} $payer */
    private static function owes(string $academyId, array $payer): bool
    {
        return ($payer['lead'] !== null && $payer['lead']->payment_state === 'PENDING')
            || self::openBills($academyId, $payer)->isNotEmpty();
    }

    /** Was paying mentioned in this conversation in the last half hour, by either side? */
    private static function talkedOfMoney(string $chatId, CarbonImmutable $at): bool
    {
        return DB::table('crm_chat_messages')->where('chat_id', $chatId)->where('sent_at', '>=', Inbox::ts($at->subMinutes(30)))
            ->orderByDesc('sent_at')->limit(8)->pluck('body')
            ->contains(fn ($body): bool => is_string($body) && preg_match(self::MONEY_WORDS, $body) === 1);
    }

    private function seenBefore(string $academyId, string $claimId, ?string $hash, ?string $reference, ?int $amount): bool
    {
        if ($hash === null && $reference === null) {
            return false;
        }

        return DB::table('whatsapp_payment_claims')->where('academy_id', $academyId)->where('id', '<>', $claimId)
            ->whereIn('status', ['RECORDED', 'REVIEW', 'DONE'])
            ->where(fn ($q) => $q->when($hash !== null, fn ($h) => $h->where('proof_hash', $hash))
                ->when($reference !== null && $amount !== null, fn ($r) => $r->orWhere(fn ($x) => $x->where('reference', $reference)->where('amount_minor', $amount))))
            ->exists();
    }

    // ── the books ────────────────────────────────────────────────────────────

    /**
     * Money on one bill, the way the panel's own "mark paid" writes it: a receipt on an academy
     * kept by receipts, the bill's own paid amount otherwise. The method and reference are the
     * receipt's; its picture becomes the bill's proof.
     */
    private function settle(string $academyId, string $invoiceId, int $amount, object $claim, ?string $userId, string $role): void
    {
        $invoice = DB::table('invoices')->where('id', $invoiceId)->where('academy_id', $academyId)->lockForUpdate()->first();
        if ($invoice === null || ! in_array($invoice->status, self::OPEN, true)) {
            throw new \RuntimeException('The bill is no longer open.');
        }
        $already = (int) $invoice->amount_paid_minor;
        $amount = min($amount, (int) $invoice->total_minor - $already);
        if ($amount <= 0) {
            throw new \RuntimeException('Nothing is owed on the bill.');
        }
        $method = (string) ($claim->method ?? 'UNKNOWN');
        $why = 'واتساب: '.self::METHOD_LABEL[$method].($claim->note !== null ? ' — '.$claim->note : '');
        $proof = null;
        if ($claim->proof_path !== null && Storage::disk('local')->exists((string) $claim->proof_path)) {
            $proof = "invoice-payment-proofs/{$academyId}/{$invoiceId}/".Str::uuid().'.'.pathinfo((string) $claim->proof_path, PATHINFO_EXTENSION);
            Storage::disk('local')->copy((string) $claim->proof_path, $proof);
        }

        if (Ledger::enabledFor($academyId)) {
            app(Ledger::class)->record($academyId, [], $amount, (string) $invoice->currency, [
                'invoice_id' => $invoiceId, 'method' => self::LEDGER_METHOD[$method] ?? 'OTHER', 'reference' => $claim->reference,
                'proof_path' => $proof, 'note' => $why, 'received_by' => $userId, 'actor_role' => $role,
            ]);

            return;
        }

        $paid = $already + $amount;
        $full = $paid >= (int) $invoice->total_minor;
        DB::table('invoices')->where('id', $invoiceId)->update([
            'status' => $full ? 'PAID' : 'PARTIALLY_PAID',
            'amount_paid_minor' => $paid,
            'payment_method' => self::CLASSIC_METHOD[$method] ?? 'OTHER',
            'payment_reason' => mb_substr($why, 0, 1000),
            'payment_reference' => $claim->reference,
            'updated_at' => now(),
            ...($full ? ['paid_at' => now()] : []),
            ...($proof !== null ? ['payment_proof_path' => $proof] : []),
        ]);
        Audit::log('invoice.marked_paid', 'invoice', $invoiceId, $academyId, $userId, $role, after: [
            'status' => $full ? 'PAID' : 'PARTIALLY_PAID', 'payment_method' => self::CLASSIC_METHOD[$method] ?? 'OTHER',
            'amount_paid_minor' => $paid, 'payment_reference' => $claim->reference, 'has_payment_proof' => $proof !== null,
            'via' => 'whatsapp', 'claim_id' => (string) $claim->id,
        ]);
    }

    // ── asking the desk ──────────────────────────────────────────────────────

    /**
     * @param  ?array{guardians: list<string>, students: list<string>, lead: ?object}  $payer
     * @return 'review'
     */
    private function ask(string $academyId, object $claim, string $reason, CarbonImmutable $now, ?array $payer = null): string
    {
        DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update(['status' => 'REVIEW', 'reason' => $reason, 'updated_at' => DB::raw('now()')]);
        $claim = DB::table('whatsapp_payment_claims')->where('id', $claim->id)->first();
        // The rep sees it on the lead's own page too.
        if (($payer['lead'] ?? null) !== null && $payer['guardians'] === [] && $payer['students'] === []) {
            LeadTimeline::log($academyId, (string) $payer['lead']->id, LeadTimeline::NOTE,
                'واتساب: العميل أرسل ما يفيد الدفع'.($claim->amount_minor !== null ? ' ('.self::money((int) $claim->amount_minor, $claim->currency).')' : '').'. في انتظار تسجيل المدفوعات.',
                ['event' => 'WA_PAYMENT', 'claim' => (string) $claim->id], Inbox::SYSTEM_USER_ID);
        }
        $this->tell($academyId, $claim, $now);

        return 'review';
    }

    /** @return 'ignored' */
    private function close(object $claim, string $status, ?string $reason, CarbonImmutable $now): string
    {
        DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update([
            'status' => $status, 'reason' => $reason, 'resolved_at' => Inbox::ts($now), 'updated_at' => DB::raw('now()'),
        ]);

        return 'ignored';
    }

    /** One message to each of the payments desk's destinations that hear of WhatsApp payments. */
    private function tell(string $academyId, object $claim, CarbonImmutable $now): void
    {
        $targets = Desks::targets($academyId, Desks::PAYMENTS, Desks::WA_PAYMENTS);
        $token = $targets !== [] ? $this->sender->tokenFor($academyId, Desks::PAYMENTS) : null;
        if ($token === null) {
            return;
        }
        $body = self::message($academyId, $claim);
        $sent = false;
        foreach ($targets as $target) {
            $sent = ($this->client->sendMessage($token, $target['jid'], $body)['ok'] ?? false) || $sent;
        }
        if ($sent) {
            DB::table('whatsapp_payment_claims')->where('id', $claim->id)->update(['alerted_at' => Inbox::ts($now)]);
        }
    }

    public static function message(string $academyId, object $claim): string
    {
        $recorded = $claim->status === 'RECORDED';
        $who = trim((string) ($claim->contact_name ?? ''));
        $lineName = $claim->line_id !== null ? DB::table('crm_inbox_lines')->where('id', $claim->line_id)->value('name') : null;
        $lines = [
            $recorded ? '*تحويل من الواتساب: تم تسجيله*' : '*تحويل من الواتساب: يحتاج من يسجله*',
            trim(($who !== '' ? $who.' · ' : '').(string) ($claim->contact_phone ?? ''), ' ·'),
            $claim->amount_minor !== null
                ? 'المبلغ: '.self::money((int) $claim->amount_minor, $claim->currency).' · '.self::METHOD_LABEL[(string) ($claim->method ?? 'UNKNOWN')]
                : 'المبلغ: لم يُقرأ',
        ];
        if ($claim->reference !== null) {
            $lines[] = 'المرجع: '.$claim->reference;
        }
        if ($recorded) {
            $bills = self::billNames($academyId, json_decode((string) $claim->invoice_ids, true) ?: []);
            $lines[] = 'سُجّل على: '.($bills !== [] ? implode('، ', $bills) : 'الفاتورة');
        } else {
            $lines[] = 'السبب: '.(self::REASON_LABEL[(string) $claim->reason] ?? 'يحتاج مراجعة');
        }
        if ($claim->note !== null) {
            $lines[] = 'ملاحظة: '.$claim->note;
        }
        $lines[] = 'وصل على: '.($lineName ?? 'رقم محذوف').' ('.Desks::label((string) $claim->desk).')';
        if (! $recorded) {
            $lines[] = rtrim(AcademyUrl::origin($academyId), '/').'/whatsapp';
        }

        return implode("\n", array_filter($lines, fn (string $l): bool => $l !== ''));
    }

    /**
     * @param  list<string>  $ids
     * @return list<string>
     */
    public static function billNames(string $academyId, array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        return DB::table('invoices as inv')
            ->leftJoin('guardians as g', 'g.id', '=', 'inv.guardian_id')->leftJoin('students as s', 's.id', '=', 'inv.student_id')
            ->where('inv.academy_id', $academyId)->whereIn('inv.id', $ids)->orderBy('inv.created_at')
            ->get([DB::raw('coalesce(g.full_name, s.full_name, inv.payer_name) as payer_name'), 'inv.period_year', 'inv.period_month'])
            ->map(fn (object $b): string => trim((string) $b->payer_name).' '.sprintf('%02d/%04d', (int) $b->period_month, (int) $b->period_year))->all();
    }

    public static function money(int $minor, ?string $currency): string
    {
        $text = rtrim(rtrim(number_format($minor / 100, 2, '.', ','), '0'), '.');

        return trim($text.' '.(string) $currency);
    }

    private static function extension(string $mime): string
    {
        return match ($mime) {
            'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif', default => 'jpg',
        };
    }
}
