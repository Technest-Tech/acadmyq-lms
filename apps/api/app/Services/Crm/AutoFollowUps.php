<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\Desks;
use App\Support\CountryClocks;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * المتابعة التلقائية (Ahmed 2026-12-31): the customers a sales desk forgets. Four kinds, and each
 * is read from the books the desk already keeps, never guessed by a model:
 *
 *   UNANSWERED  the customer wrote on a linked number and nobody answered for a day;
 *   SILENT      we answered, and the customer has said nothing for two days;
 *   DUE         a lead we were talking to, whose follow-up day has passed, with no conversation
 *               on a linked number;
 *   FORM        a lead that came from the site or an ad form and never wrote on WhatsApp.
 *
 * The words are fixed texts the owner approved, in the customer's own language (Arabic, English or
 * French: the language they wrote in, then the form's, then the section's). A lead gets two
 * messages at most, three days apart, inside the customer's own daytime, and never when a trial is
 * booked, something urgent is open on it, the conversation says they are not interested or have
 * paid, or the number belongs to somebody the academy knows.
 *
 * For now this only ever runs as a trial (`DRY`): it writes the list of who would be written to
 * and with what, and sends nothing. Sending from a rep's own number is a separate step.
 */
final class AutoFollowUps
{
    public const KINDS = ['UNANSWERED', 'SILENT', 'DUE', 'FORM'];

    public const LANGS = ['ar', 'en', 'fr'];

    public const DEFAULTS = ['enabled' => false, 'cap' => 20];

    /** Messages a lead may ever get, and the days between the first and the last. */
    public const MOST = 2;

    public const GAP_DAYS = 3;

    /** The customer's own daytime: from this hour, and before this one. */
    public const FROM_HOUR = 10;

    public const TO_HOUR = 20;

    /** How many a line is given in one sweep, so a day's messages are spread over it. */
    private const A_SWEEP = 4;

    private const STAGES_OUT = ['NOT_INTERESTED', 'NOT_A_LEAD', 'PAID', 'PAYMENT_PENDING', 'TRIAL_AGREED', 'TRIAL_DONE'];

    /** The approved words. `{academy}` is the academy's name in that language. */
    public const TEXTS = [
        'UNANSWERED' => [
            'ar' => 'السلام عليكم، معاك {academy}. آسفين على التأخير في الرد. لسه محتاج مساعدة في اللي سألت عنه؟',
            'en' => 'Assalamu alaikum, this is {academy}. Sorry for the late reply. Do you still need help with your question?',
            'fr' => 'Assalamou alaykoum, ici {academy}. Désolés pour le retard de réponse. Avez-vous toujours besoin d\'aide concernant votre question ?',
        ],
        'FOLLOW' => [
            'ar' => 'السلام عليكم، بتابع معاك بخصوص استفسارك في {academy}. تحب نحددلك ميعاد للحصة التجريبية المجانية؟',
            'en' => 'Assalamu alaikum, just following up on your enquiry with {academy}. Would you like us to book your free trial lesson?',
            'fr' => 'Assalamou alaykoum, je reviens vers vous au sujet de votre demande auprès de {academy}. Souhaitez-vous réserver votre cours d\'essai gratuit ?',
        ],
        'LAST' => [
            'ar' => 'السلام عليكم، دي آخر متابعة مني عشان مزعجكش. لو لسه مهتم بالحصة التجريبية المجانية ابعتلي أي وقت وأنا معاك.',
            'en' => 'Assalamu alaikum, this is my last follow-up so I do not disturb you. If you are still interested in the free trial lesson, message me any time.',
            'fr' => 'Assalamou alaykoum, c\'est mon dernier message pour ne pas vous déranger. Si le cours d\'essai gratuit vous intéresse toujours, écrivez-moi quand vous voulez.',
        ],
        'FORM' => [
            'ar' => 'السلام عليكم، معاك {academy}. وصلنا طلبك. تحب نبدأ بحصة تجريبية مجانية؟ قولي سن الطالب والميعاد المناسب ليك.',
            'en' => 'Assalamu alaikum, this is {academy}. We received your request. Would you like to start with a free trial lesson? Please tell me the student\'s age and a time that suits you.',
            'fr' => 'Assalamou alaykoum, ici {academy}. Nous avons bien reçu votre demande. Souhaitez-vous commencer par un cours d\'essai gratuit ? Indiquez-moi l\'âge de l\'élève et un horaire qui vous convient.',
        ],
    ];

    /** Calling codes whose country keeps one usual clock; the longest match wins. */
    private const DIALS = [
        '1' => 'America/New_York', '20' => 'Africa/Cairo', '212' => 'Africa/Casablanca', '213' => 'Africa/Algiers',
        '216' => 'Africa/Tunis', '218' => 'Africa/Tripoli', '221' => 'Africa/Dakar', '222' => 'Africa/Nouakchott',
        '223' => 'Africa/Bamako', '225' => 'Africa/Abidjan', '227' => 'Africa/Niamey', '249' => 'Africa/Khartoum',
        '262' => 'Indian/Reunion', '269' => 'Indian/Comoro', '27' => 'Africa/Johannesburg', '30' => 'Europe/Athens',
        '31' => 'Europe/Amsterdam', '32' => 'Europe/Brussels', '33' => 'Europe/Paris', '34' => 'Europe/Madrid',
        '352' => 'Europe/Luxembourg', '353' => 'Europe/Dublin', '358' => 'Europe/Helsinki', '39' => 'Europe/Rome',
        '41' => 'Europe/Zurich', '43' => 'Europe/Vienna', '44' => 'Europe/London', '45' => 'Europe/Copenhagen',
        '46' => 'Europe/Stockholm', '47' => 'Europe/Oslo', '48' => 'Europe/Warsaw', '49' => 'Europe/Berlin',
        '60' => 'Asia/Kuala_Lumpur', '61' => 'Australia/Sydney', '62' => 'Asia/Jakarta', '64' => 'Pacific/Auckland',
        '65' => 'Asia/Singapore', '7' => 'Europe/Moscow', '90' => 'Europe/Istanbul', '91' => 'Asia/Kolkata',
        '92' => 'Asia/Karachi', '961' => 'Asia/Beirut', '962' => 'Asia/Amman', '964' => 'Asia/Baghdad',
        '965' => 'Asia/Kuwait', '966' => 'Asia/Riyadh', '967' => 'Asia/Aden', '968' => 'Asia/Muscat',
        '970' => 'Asia/Hebron', '971' => 'Asia/Dubai', '973' => 'Asia/Bahrain', '974' => 'Asia/Qatar',
    ];

    private static ?bool $ready = null;

    public static function ready(): bool
    {
        return self::$ready ??= Schema::hasTable('crm_auto_followups');
    }

    /** @return array{enabled: bool, cap: int, names: array<string, string>} */
    public static function settings(string $academyId): array
    {
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', Desks::SALES)->value('options');
        $auto = (array) (((array) json_decode((string) ($raw ?? '{}'), true))['auto'] ?? []);
        $names = [];
        foreach (self::LANGS as $lang) {
            $name = trim((string) ($auto['names'][$lang] ?? ''));
            if ($name !== '') {
                $names[$lang] = mb_substr($name, 0, 80);
            }
        }

        return [
            'enabled' => (bool) ($auto['enabled'] ?? self::DEFAULTS['enabled']),
            'cap' => max(1, min(60, (int) ($auto['cap'] ?? self::DEFAULTS['cap']))),
            'names' => $names,
        ];
    }

    /** @param  array{enabled?: bool, cap?: int, names?: array<string, string>}  $changes */
    public static function save(string $academyId, array $changes): void
    {
        $now = self::settings($academyId);
        Desks::saveOption($academyId, Desks::SALES, 'auto', array_replace($now, array_intersect_key($changes, $now)));
    }

    /** The words for one message: which text, in which language, with the academy's name in it. */
    public static function text(string $kind, int $step, string $lang, string $academy): string
    {
        $key = match (true) {
            $kind === 'UNANSWERED' => 'UNANSWERED',
            $step > 1 => 'LAST',
            $kind === 'FORM' => 'FORM',
            default => 'FOLLOW',
        };

        return str_replace('{academy}', $academy, self::TEXTS[$key][$lang] ?? self::TEXTS[$key]['ar']);
    }

    /**
     * The language to write in: what the customer wrote in, then what the form said, then the
     * section the lead is filed under. Arabic when nothing says otherwise.
     *
     * @param  list<string>  $wrote  the customer's own latest messages
     */
    public static function language(array $wrote, ?string $form, ?string $section): string
    {
        $text = mb_strtolower(implode(' ', $wrote));
        $arabic = preg_match_all('/\p{Arabic}/u', $text);
        $latin = preg_match_all('/[a-zà-ÿœ]/u', $text);
        if ($arabic + $latin >= 3) {
            if ($arabic >= $latin) {
                return 'ar';
            }
            $fr = preg_match_all('/[àâçéèêëîïôùûœ]|\b(bonjour|bonsoir|salut|merci|oui|non|je|j\'ai|vous|nous|est|pour|cours|avec|svp|prix|tarif|combien|enfant|fille|fils|ans|comment|pas|une|des|les|mon|ma)\b/u', $text);
            $en = preg_match_all('/\b(hello|hi|thanks|thank|yes|no|the|is|are|for|my|your|you|we|please|price|how|much|what|want|would|like|child|son|daughter|years|old|class|classes|lesson|and|can|do)\b/u', $text);
            if ($fr !== $en) {
                return $fr > $en ? 'fr' : 'en';
            }
        }
        $form = strtolower(trim((string) $form));
        if (in_array($form, self::LANGS, true)) {
            return $form;
        }
        if ($arabic + $latin >= 3) {
            return in_array($section, ['fr', 'en'], true) ? $section : 'en';
        }

        return in_array($section, ['fr', 'en'], true) ? $section : 'ar';
    }

    /** The clock the customer most likely keeps: the form's country, then the number's, then ours. */
    public static function zone(?string $phone, ?string $country, string $fallback): string
    {
        $usual = CountryClocks::usual($country);
        if ($usual !== null) {
            return $usual;
        }
        $digits = ltrim((string) $phone, '+');
        for ($n = 3; $n >= 1; $n--) {
            $zone = self::DIALS[substr($digits, 0, $n)] ?? null;
            if ($zone !== null) {
                return $zone;
            }
        }

        return $fallback;
    }

    /**
     * One pass for an academy, inside its tenant context. Returns how many messages it decided on.
     * In a trial run they are only written down.
     */
    public static function sweep(string $academyId, CarbonImmutable $now): int
    {
        if (! self::ready()) {
            return 0;
        }
        $settings = self::settings($academyId);
        if (! $settings['enabled']) {
            return 0;
        }
        // Two workers on the same minute: the second finds the door shut and leaves.
        if (! DB::selectOne('select pg_try_advisory_xact_lock(hashtextextended(?, 0)) as ok', ['auto-followups:'.$academyId])->ok) {
            return 0;
        }
        $lines = DB::table('crm_inbox_lines')->where('academy_id', $academyId)->whereNull('deleted_at')->where('status', 'CONNECTED')
            ->orderBy('created_at')->get(['id', 'department', 'phone'])->keyBy('id');
        if ($lines->isEmpty()) {
            return 0;
        }
        $zone = Inbox::timezone($academyId);
        $today = $now->setTimezone($zone)->toDateString();
        $academy = DB::table('academies')->where('id', $academyId)->first(['name', 'brand_display_name']);
        $name = fn (string $lang): string => $settings['names'][$lang] ?? (trim((string) ($academy->brand_display_name ?? '')) ?: (string) ($academy->name ?? ''));

        // What each line has had today, and what each lead has had so far.
        $dayStart = Inbox::ts($now->setTimezone($zone)->startOfDay());
        $used = DB::table('crm_auto_followups')->where('academy_id', $academyId)->where('created_at', '>=', $dayStart)
            ->selectRaw('line_id, count(*) as n')->groupBy('line_id')->pluck('n', 'line_id')->all();
        $had = DB::table('crm_auto_followups')->where('academy_id', $academyId)
            ->selectRaw('lead_id, count(*) as n, max(created_at) as last_at')->groupBy('lead_id')->get()->keyBy('lead_id');

        $picked = [];
        foreach (self::candidates($academyId, $now) as $lead) {
            $prior = $had[$lead->id] ?? null;
            if ($prior !== null && ((int) $prior->n >= self::MOST || CarbonImmutable::parse((string) $prior->last_at)->greaterThan($now->subDays(self::GAP_DAYS)))) {
                continue;
            }
            $kind = self::kind($lead, $now, $today);
            if ($kind === null) {
                continue;
            }
            $lineId = $lead->line_id !== null && $lines->has($lead->line_id)
                ? (string) $lead->line_id
                : ($lead->chat_id === null ? $lines->firstWhere('department', $lead->department)?->id : null);
            if ($lineId === null || $lead->whatsapp_phone === $lines[$lineId]->phone) {
                continue;
            }
            $hour = (int) $now->setTimezone(self::zone($lead->whatsapp_phone, $lead->form_country, $zone))->format('G');
            if ($hour < self::FROM_HOUR || $hour >= self::TO_HOUR) {
                continue;
            }
            $picked[] = ['lead' => $lead, 'kind' => $kind, 'line' => (string) $lineId, 'step' => ($prior ? (int) $prior->n : 0) + 1];
        }
        // Somebody waiting for an answer first, then the ones who never heard from us.
        $order = array_flip(['UNANSWERED', 'FORM', 'SILENT', 'DUE']);
        usort($picked, fn (array $a, array $b): int => $order[$a['kind']] <=> $order[$b['kind']]);

        $written = 0;
        $sweep = [];
        foreach ($picked as $p) {
            $line = $p['line'];
            if (($used[$line] ?? 0) >= $settings['cap'] || ($sweep[$line] ?? 0) >= self::A_SWEEP) {
                continue;
            }
            $lead = $p['lead'];
            // The academy's own people are never written to as customers.
            if ($lead->chat_id === null && Inbox::knownAs($academyId, (string) $lead->whatsapp_phone) !== null) {
                continue;
            }
            $wrote = $lead->chat_id === null ? [] : DB::table('crm_chat_messages')->where('academy_id', $academyId)->where('chat_id', $lead->chat_id)
                ->where('from_me', false)->whereNotNull('body')->orderByDesc('sent_at')->limit(8)->pluck('body')->all();
            $lang = self::language($wrote, $lead->form_lang, $lines[$line]->department ?? $lead->department);
            DB::table('crm_auto_followups')->insert([
                'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'lead_id' => $lead->id, 'chat_id' => $lead->chat_id, 'line_id' => $line,
                'kind' => $p['kind'], 'step' => $p['step'], 'lang' => $lang, 'body' => self::text($p['kind'], $p['step'], $lang, $name($lang)),
                'status' => 'DRY', 'created_at' => Inbox::ts($now),
            ]);
            $used[$line] = ($used[$line] ?? 0) + 1;
            $sweep[$line] = ($sweep[$line] ?? 0) + 1;
            $written++;
        }

        return $written;
    }

    /** Which of the four this lead is, or null when it is nobody's to write to now. */
    private static function kind(object $lead, CarbonImmutable $now, string $today): ?string
    {
        $due = $lead->follow_up_at !== null ? substr((string) $lead->follow_up_at, 0, 10) : null;
        if ($lead->chat_id !== null) {
            if ($lead->known_as !== null || in_array($lead->stage, self::STAGES_OUT, true)) {
                return null;
            }
            $in = $lead->last_in_at !== null ? CarbonImmutable::parse((string) $lead->last_in_at) : null;
            $out = $lead->last_out_at !== null ? CarbonImmutable::parse((string) $lead->last_out_at) : null;
            if ($in !== null && ($out === null || $in->greaterThan($out))) {
                return $in->lessThanOrEqualTo($now->subDay()) && $in->greaterThanOrEqualTo($now->subDays(14)) ? 'UNANSWERED' : null;
            }
            // A day somebody set for later is somebody's plan: it is left to them.
            if ($out !== null && $out->lessThanOrEqualTo($now->subDays(2)) && $out->greaterThanOrEqualTo($now->subDays(21)) && ($due === null || $due <= $today)) {
                return 'SILENT';
            }

            return null;
        }
        $created = CarbonImmutable::parse((string) $lead->created_at);
        if ($lead->status === 'NEW') {
            return $lead->from_form && $created->lessThanOrEqualTo($now->subHour()) && $created->greaterThanOrEqualTo($now->subDays(30)) ? 'FORM' : null;
        }

        return $due !== null && $due < $today && $due >= CarbonImmutable::parse($today)->subDays(30)->toDateString() ? 'DUE' : null;
    }

    /** @return list<object> open leads with a usable number, each with its latest conversation on a linked number */
    private static function candidates(string $academyId, CarbonImmutable $now): array
    {
        $urgent = UrgentMatters::ready()
            ? 'and not exists (select 1 from crm_urgent_matters m where m.academy_id = l.academy_id and m.lead_id = l.id and m.closed_at is null)'
            : '';

        return DB::select(<<<SQL
            select l.id, l.full_name, l.whatsapp_phone, l.status, l.department, l.follow_up_at, l.created_at,
                   l.intake->>'lang' as form_lang, l.intake->>'country' as form_country,
                   (l.intake is not null or l.source in ('WEBSITE', 'FACEBOOK')) as from_form,
                   c.id as chat_id, c.line_id, c.last_in_at, c.last_out_at, c.stage, c.known_as
              from crm_leads l
              left join lateral (
                select c.id, c.line_id, c.last_in_at, c.last_out_at, c.stage, c.known_as
                  from crm_chats c join crm_inbox_lines n on n.id = c.line_id and n.deleted_at is null
                 where c.academy_id = l.academy_id and c.lead_id = l.id
                 order by c.last_at desc nulls last limit 1
              ) c on true
             where l.academy_id = ? and l.deleted_at is null and l.status in ('NEW', 'CONTACTED', 'INTERESTED')
               and l.whatsapp_phone ~ '^\\+[1-9][0-9]{7,14}$'
               and not exists (select 1 from users u where u.phone = l.whatsapp_phone)
               and not exists (select 1 from trials t where t.academy_id = l.academy_id and t.lead_id = l.id
                                and t.deleted_at is null and t.status = 'SCHEDULED' and t.scheduled_at_utc > ?)
               {$urgent}
             order by l.created_at desc
             limit 1500
            SQL, [$academyId, Inbox::ts($now)]);
    }

    /**
     * What the owner reads: the switch, the approved words, and the latest list.
     *
     * @return array<string, mixed>
     */
    public static function page(string $academyId, CarbonImmutable $now): array
    {
        $settings = self::settings($academyId);
        $zone = Inbox::timezone($academyId);
        $rows = ! self::ready() ? collect() : DB::table('crm_auto_followups as f')
            ->join('crm_leads as l', 'l.id', '=', 'f.lead_id')->leftJoin('crm_inbox_lines as n', 'n.id', '=', 'f.line_id')
            ->where('f.academy_id', $academyId)->orderByDesc('f.created_at')->limit(120)
            ->get(['f.id', 'f.lead_id', 'l.full_name', 'f.kind', 'f.step', 'f.lang', 'f.body', 'f.status', 'f.created_at', 'n.name as line']);
        $week = ! self::ready() ? collect() : DB::table('crm_auto_followups')->where('academy_id', $academyId)
            ->where('created_at', '>=', Inbox::ts($now->subDays(7)))->selectRaw('kind, lang, count(*) as n')->groupBy('kind', 'lang')->get();
        $today = ! self::ready() ? 0 : DB::table('crm_auto_followups')->where('academy_id', $academyId)
            ->where('created_at', '>=', Inbox::ts($now->setTimezone($zone)->startOfDay()))->count();
        $by = fn (string $column): array => $week->groupBy($column)->map(fn ($g): int => (int) $g->sum('n'))->all();

        return [
            'enabled' => $settings['enabled'],
            'mode' => 'DRY',
            'cap' => $settings['cap'],
            'most' => self::MOST,
            'gap_days' => self::GAP_DAYS,
            'hours' => ['from' => self::FROM_HOUR, 'to' => self::TO_HOUR],
            'today' => $today,
            'week' => ['total' => (int) $week->sum('n'), 'by_kind' => $by('kind'), 'by_lang' => $by('lang')],
            'rows' => $rows->map(fn (object $r): array => [
                'id' => $r->id, 'lead_id' => $r->lead_id, 'who' => (string) $r->full_name, 'kind' => $r->kind, 'step' => (int) $r->step,
                'lang' => $r->lang, 'text' => $r->body, 'status' => $r->status, 'line' => $r->line,
                'at' => CarbonImmutable::parse((string) $r->created_at)->toIso8601String(),
            ])->all(),
        ];
    }
}
