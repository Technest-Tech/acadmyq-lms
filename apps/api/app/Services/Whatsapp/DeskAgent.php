<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Models\User;
use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\AssistantTools;
use App\Services\Ai\Claude;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\SalesAgent;
use App\Services\Crm\SalesAgentBrief;
use App\Services\Crm\SalesAgentTools;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Throwable;

/**
 * A desk's assistant (part of `whatsapp.desks`, each desk's own switch; Ahmed 2026-12-26 for sales,
 * 2026-12-27 for supervision and payments): instead of one coded rule per reminder, the owner
 * writes in plain words what he wants followed up, and Claude looks at the desk through the day
 * and talks to its team, by name, on their WhatsApp group. It sits beside the coded reminders,
 * which keep their exact times; it replaces none of them.
 *
 *   sales        {@see SalesAgentBrief} + {@see SalesAgentTools}: the leads. It also keeps their
 *                records by itself, each change undoable, and asks for a yes before what is a
 *                person's call.
 *   supervision  {@see DeskAgentBrief} + {@see DeskAgentTools}: families and teachers left waiting,
 *   payments     lessons nobody marked, transfers to check, money that is late. These two TALK
 *                ONLY: they change nothing in the academy's records.
 *
 *   • {@see next()} — on the minute sweep: which desk to look at, if any. Every N minutes in
 *     working hours (at any hour when the desks never close), at once when the team typed on the group, when the owner pressed "look now",
 *     or (sales) when a conversation's reading says something on our side needs putting right.
 *   • {@see run()} — one look. Nothing changed since the last one → no call to Claude at all.
 *   • {@see heard()} / {@see overheard()} — what the team types on the group, kept for the next look.
 *
 * A dry run (the default) sends nothing and changes nothing: the log shows what it would have
 * said, and to whom. Live needs a linked number and a group to talk on. The sales assistant talks
 * from the number chosen for its desk, or from the academy's own when none is; the supervision and
 * payments ones only from a number of their desk's own. None ever writes to a customer.
 */
final class DeskAgent
{
    /** Each desk's name on the academy's meter, and its key in `ai.feature_models`. */
    public const FEATURES = [
        Desks::SALES => 'sales_agent',
        Desks::SUPERVISION => 'supervision_agent',
        Desks::PAYMENTS => 'payments_agent',
    ];

    public const MODES = ['DRY', 'LIVE'];

    public const EVERY = [15, 30, 60, 120];

    public const DEFAULTS = [
        'enabled' => false, 'mode' => 'DRY', 'acts' => true, 'every_minutes' => 30, 'group_id' => null,
        'per_day' => 25, 'per_person_daily' => 6, 'instructions' => null, 'run_requested_at' => null,
    ];

    public const INSTRUCTIONS_MAX = 6000;

    /** Turns of one look: each is a call to Claude. */
    private const STEPS = 14;

    /** The most one turn may write, its thinking included. */
    private const TOKENS = 6000;

    /** Between two looks that a conversation's own trouble started. */
    private const FLAG_REST_MINUTES = 5;

    /** With nothing changed, it still looks this often: time passing is itself news. */
    private const QUIET_MINUTES = 60;

    /** The same at night, on a desk that never closes: only something new is worth a look then. */
    private const NIGHT_QUIET_MINUTES = 180;

    /** On a desk that never closes, what was said this long ago is still remembered after midnight. */
    private const REMEMBERS_HOURS = 12;

    /** A message from the team nobody could look at for this long is let go. */
    private const HEARD_HOURS = 12;

    /** A proposal nobody answered stops waiting. */
    private const PROPOSAL_HOURS = 24;

    private static bool $ready = false;

    public function __construct(
        private readonly Claude $claude,
        private readonly AiBudget $budget,
        private readonly WasenderClient $client,
        private readonly AssistantTools $lookups,
    ) {}

    // ── the switch ───────────────────────────────────────────────────────────

    /**
     * Do its tables say whose desk a row is? During a deploy the code runs for a few minutes before
     * the migration does: until then no desk's assistant looks at anything.
     */
    public static function ready(): bool
    {
        return self::$ready = self::$ready || (Desks::ready() && Schema::hasColumn('crm_agent_runs', 'desk'));
    }

    /** One desk's rows of `crm_agent_runs`, `crm_agent_actions` or `crm_agent_heard`. */
    public static function rows(string $table, string $academyId, string $desk): Builder
    {
        $rows = DB::table($table)->where('academy_id', $academyId);

        return match (true) {
            self::ready() => $rows->where('desk', $desk),
            $desk === Desks::SALES => $rows,
            default => $rows->whereRaw('false'),
        };
    }

    /** @return array{enabled: bool, mode: string, acts: bool, every_minutes: int, group_id: ?string, per_day: int, per_person_daily: int, instructions: ?string, run_requested_at: ?string} */
    public static function options(mixed $raw, string $desk): array
    {
        $raw = is_array($raw) ? $raw : [];
        $text = is_string($raw['instructions'] ?? null) ? trim($raw['instructions']) : '';

        return [
            'enabled' => (bool) ($raw['enabled'] ?? false),
            'mode' => in_array($raw['mode'] ?? null, self::MODES, true) ? (string) $raw['mode'] : 'DRY',
            // Only the sales desk's has anything it may change; the others talk and nothing else.
            'acts' => $desk === Desks::SALES && (bool) ($raw['acts'] ?? true),
            'every_minutes' => in_array((int) ($raw['every_minutes'] ?? 0), self::EVERY, true) ? (int) $raw['every_minutes'] : 30,
            'group_id' => is_string($raw['group_id'] ?? null) && Str::isUuid($raw['group_id']) ? $raw['group_id'] : null,
            'per_day' => max(1, min(100, (int) ($raw['per_day'] ?? self::DEFAULTS['per_day']))),
            'per_person_daily' => max(1, min(30, (int) ($raw['per_person_daily'] ?? self::DEFAULTS['per_person_daily']))),
            // Null = the default text, so a later change of the default reaches who never edited it.
            'instructions' => $text === '' || $text === trim(self::defaultInstructions($desk)) ? null : mb_substr($text, 0, self::INSTRUCTIONS_MAX),
            'run_requested_at' => is_string($raw['run_requested_at'] ?? null) ? $raw['run_requested_at'] : null,
        ];
    }

    public static function defaultInstructions(string $desk): string
    {
        return $desk === Desks::SALES ? SalesAgent::defaultInstructions() : DeskAgentPrompt::defaultInstructions($desk);
    }

    /**
     * Everything one look needs to know about the desk, or null when its assistant is off here.
     * `blocked` says why it cannot run although it is on. Runs inside the academy's context.
     *
     * @return ?array{desk: string, enabled: bool, mode: string, acts: bool, every_minutes: int, per_day: int, per_person_daily: int, instructions: string,
     *     run_requested_at: ?string, token: ?string, line_id: ?string, group_jid: ?string, group_name: ?string,
     *     hours: array{from: string, to: string, all_day: bool}, blocked: ?string}
     */
    public static function state(string $academyId, string $desk): ?array
    {
        if (! self::ready() || ! Desks::on($academyId)) {
            return null;
        }
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->value('options');
        $options = self::options(is_string($raw) ? (json_decode($raw, true)['agent'] ?? null) : null, $desk);
        if (! $options['enabled']) {
            return null;
        }
        // The number the owner chose for the desk. The sales assistant also talks from the academy's
        // own when none is chosen (or the chosen one dropped); the two others never do.
        $sender = Desks::sender($academyId, $desk);
        $token = $sender['token'] ?? ($desk === Desks::SALES ? Desks::ownToken($academyId) : null);
        $group = $options['group_id'] !== null
            ? DB::table('whatsapp_groups')->where('id', $options['group_id'])->where('academy_id', $academyId)->where('desk', $desk)
                ->where('kind', '!=', 'DIRECT')->where('is_active', true)->first(['jid', 'name', 'label'])
            : null;
        $settings = Inbox::settings($academyId);

        return [
            ...$options,
            'desk' => $desk,
            'instructions' => $options['instructions'] ?? self::defaultInstructions($desk),
            'token' => $token,
            // Null beside a token = the academy's own number.
            'line_id' => $sender['line_id'] ?? null,
            'group_jid' => $group?->jid,
            'group_name' => $group !== null ? (string) ($group->label ?? $group->name) : null,
            'hours' => Inbox::hours($settings),
            // A dry run needs neither: nothing leaves.
            'blocked' => $options['mode'] !== 'LIVE' ? null : ($token === null ? 'NO_NUMBER' : ($group === null ? 'NO_GROUP' : null)),
        ];
    }

    /** Merge a change into a desk's assistant options. Runs inside the academy's context. */
    public static function patch(string $academyId, string $desk, array $changes): void
    {
        $row = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->first();
        $options = is_string($row->options ?? null) ? (json_decode($row->options, true) ?: []) : [];
        $options['agent'] = $changes + self::options($options['agent'] ?? null, $desk);
        DB::table('whatsapp_desks')->upsert(
            [['academy_id' => $academyId, 'desk' => $desk, 'send_line_id' => $row->send_line_id ?? null, 'options' => json_encode($options), 'updated_at' => now()]],
            ['academy_id', 'desk'], ['options', 'updated_at'],
        );
    }

    /**
     * Tell the gateway which groups the desk's number listens in: its live assistant's. The sales
     * assistant may talk from the academy's own number, whose list it shares with the WhatsApp
     * assistant. Called whenever the desk's choices are saved. Runs inside the academy's context.
     */
    public function listen(string $academyId, string $desk): void
    {
        if (! self::ready()) {
            return;
        }
        $own = $desk === Desks::SALES ? Desks::ownToken($academyId) : null;
        if ($own !== null) {
            $this->client->watchGroups($own, Assistant::listens($academyId));
        }
        $sender = Desks::sender($academyId, $desk);
        if ($sender !== null) {
            $this->client->watchGroups($sender['token'], self::listening($academyId, $sender['line_id']));
        }
    }

    /**
     * The group to listen in on the ACADEMY'S OWN number: the sales assistant's, while it is live
     * there. Empty for every academy without the feature, and when that desk has a number of its own.
     *
     * @return list<string>
     */
    public static function ownGroups(string $academyId): array
    {
        $state = self::state($academyId, Desks::SALES);

        return $state !== null && $state['mode'] === 'LIVE' && $state['blocked'] === null && $state['line_id'] === null
            ? [(string) $state['group_jid']]
            : [];
    }

    /**
     * The groups one sending number listens in. Two desks may send from the same number, and the
     * gateway keeps the last list it was told: so it is always told all of them.
     *
     * @return list<string>
     */
    private static function listening(string $academyId, string $lineId): array
    {
        $jids = [];
        foreach (Desks::DESKS as $desk) {
            $state = self::state($academyId, $desk);
            if ($state !== null && $state['mode'] === 'LIVE' && $state['blocked'] === null && $state['line_id'] === $lineId) {
                $jids[] = (string) $state['group_jid'];
            }
        }

        return array_values(array_unique($jids));
    }

    // ── what the team types ──────────────────────────────────────────────────

    /**
     * A text typed in a live assistant's group, on the number it talks from: the desk's (the
     * gateway's `message.inbound` with that line's id) or, with no line, the academy's own. Runs
     * inside the academy's context.
     *
     * @param  array<string, mixed>  $data
     */
    public static function heard(string $academyId, ?string $lineId, array $data, CarbonImmutable $now): void
    {
        $state = self::stateOfGroup($academyId, (string) ($data['group'] ?? ''));
        if ($state === null || $state['mode'] !== 'LIVE' || $state['blocked'] !== null || $state['line_id'] !== $lineId) {
            return;
        }
        self::keep($academyId, $state, $data, (string) ($data['from'] ?? ''), null, $now);
    }

    /**
     * The same, in a dry run: nothing of the desk's own is in the group yet, but a read-only number
     * of one of its people may be, and what that number sees is enough to show what the assistant
     * would have answered. Supervision and payments only; the sales assistant's dry run reads no
     * group. Runs inside the academy's context.
     *
     * @param  array<string, mixed>  $data  the gateway's `group.message`
     */
    public static function overheard(string $academyId, array $data, CarbonImmutable $now): void
    {
        if (($data['kind'] ?? null) !== 'text') {
            return;
        }
        $state = self::stateOfGroup($academyId, (string) ($data['group'] ?? ''));
        if ($state === null || $state['mode'] !== 'DRY' || $state['desk'] === Desks::SALES) {
            return;
        }
        // Written on the read-only phone itself: by whoever carries it.
        $own = ($data['fromMe'] ?? false)
            ? DB::table('crm_inbox_lines')->where('id', (string) ($data['lineId'] ?? ''))->where('academy_id', $academyId)->whereNull('deleted_at')->first(['user_id', 'name'])
            : null;
        if (($data['fromMe'] ?? false) && $own === null) {
            return;
        }
        self::keep($academyId, $state, ['name' => $own->name ?? $data['name'] ?? null] + $data, (string) ($data['phone'] ?? ''), $own?->user_id, $now);
    }

    /** The assistant whose group this is, or null. A group belongs to one desk only. */
    private static function stateOfGroup(string $academyId, string $jid): ?array
    {
        if ($jid === '' || ! self::ready()) {
            return null;
        }
        $desk = DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('jid', $jid)->where('is_active', true)->value('desk');
        $state = in_array($desk, Desks::DESKS, true) ? self::state($academyId, $desk) : null;

        return $state !== null && (string) $state['group_jid'] === $jid ? $state : null;
    }

    /**
     * @param  array<string, mixed>  $state
     * @param  array<string, mixed>  $data
     */
    private static function keep(string $academyId, array $state, array $data, string $from, ?string $userId, CarbonImmutable $now): void
    {
        $waId = mb_substr(trim((string) ($data['msgId'] ?? '')), 0, 120);
        $text = trim((string) ($data['text'] ?? ''));
        if ($waId === '' || $text === '') {
            return;
        }
        try {
            $sentAt = CarbonImmutable::parse((string) ($data['sentAt'] ?? ''));
        } catch (Throwable) {
            $sentAt = $now;
        }
        if ($sentAt->lessThan($now->subMinutes(30))) {
            return; // history replayed after the number was offline
        }
        $digits = preg_replace('/\D+/', '', $from) ?? '';
        $phone = $userId === null && preg_match('/^[1-9][0-9]{7,14}$/', $digits) === 1 ? '+'.$digits : null;
        $userId ??= $phone === null ? null : DB::table('users as u')->join('user_roles as ur', 'ur.user_id', '=', 'u.id')
            ->where('ur.academy_id', $academyId)->where('u.is_active', true)->where('u.phone', $phone)->value('u.id');
        $quoted = trim((string) ($data['quoted'] ?? ''));
        DB::table('crm_agent_heard')->insertOrIgnore([
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'desk' => $state['desk'], 'wa_id' => $waId, 'group_jid' => (string) $state['group_jid'],
            'from_phone' => $phone, 'from_name' => mb_substr(trim((string) ($data['name'] ?? '')), 0, 80) ?: null, 'user_id' => $userId,
            'text' => mb_substr($text, 0, 2000), 'quoted_wa_id' => $quoted !== '' ? mb_substr($quoted, 0, 120) : null,
            'sent_at' => Inbox::ts($sentAt->greaterThan($now) ? $now : $sentAt),
        ]);
    }

    // ── the clock ────────────────────────────────────────────────────────────

    /**
     * Since when a thing it said is "today": midnight. A desk that never closes also remembers the
     * last hours before midnight, or it would say at 00:05 what it said at 23:40.
     *
     * @param  array{from: string, to: string, all_day: bool}  $hours
     */
    public static function since(CarbonImmutable $local, array $hours): CarbonImmutable
    {
        $midnight = $local->startOfDay();

        return $hours['all_day'] ? $midnight->min($local->subHours(self::REMEMBERS_HOURS)) : $midnight;
    }

    /** When it said something, for its own list: the date too when that was not today. */
    public static function at(CarbonImmutable $said, CarbonImmutable $local): string
    {
        return ($said->isSameDay($local) ? '' : 'yesterday ').$said->format('H:i');
    }

    /**
     * What the hours mean for this look, for the line that tells it the time.
     *
     * @param  array{from: string, to: string, all_day: bool}  $hours
     */
    public static function hoursNow(CarbonImmutable $local, array $hours): string
    {
        if (! $hours['all_day']) {
            return "Working hours {$hours['from']}–{$hours['to']}.";
        }
        $text = "The desk never closes: the team works round the clock, in shifts. Daytime is {$hours['from']}–{$hours['to']}, and that is what \"working hours\" means in the owner's instructions.";

        return $text.(InboxAlerts::daytime($local, $hours)
            ? ' It is daytime now.'
            : " IT IS NIGHT NOW. Somebody is on shift, so whatever cannot wait is said now: a customer who needs something from us, the one question something is waiting on, something due before {$hours['from']}, an answer to the team. Routine reminders, late follow-ups, lists and the day's summary wait for {$hours['from']}. Everything you do without writing on the group, you do as at any hour.");
    }

    // ── on the minute ────────────────────────────────────────────────────────

    /**
     * Why a desk's assistant should look now, or null. Runs inside the academy's context.
     *
     * @return 'MANUAL'|'REPLY'|'PASS'|'FLAG'|null
     */
    public static function due(string $academyId, string $desk, CarbonImmutable $now): ?string
    {
        $state = self::state($academyId, $desk);
        if ($state === null || $state['blocked'] !== null || ($desk === Desks::SALES && ! SalesAgent::ready())) {
            return null;
        }
        $last = self::rows('crm_agent_runs', $academyId, $desk)->orderByDesc('started_at')->first();
        $lastAt = $last !== null ? CarbonImmutable::parse((string) $last->started_at) : null;
        // One at a time; a look that died is forgotten after ten minutes.
        if ($last !== null && $last->status === 'RUNNING' && $lastAt->greaterThan($now->subMinutes(10))) {
            return null;
        }
        if ($state['run_requested_at'] !== null) {
            return 'MANUAL';
        }
        $open = InboxAlerts::open($now->setTimezone(Inbox::timezone($academyId)), $state['hours']);
        // A model that could not be reached is not asked again every minute.
        $rested = $lastAt === null || $lastAt->lessThanOrEqualTo($now->subMinutes(in_array($last->status, ['UNAVAILABLE', 'FAILED'], true) ? 5 : 1));
        // In a dry run nobody on the group is waiting for it: what they typed keeps until the next look.
        if ($rested && $state['mode'] === 'LIVE') {
            $heard = self::rows('crm_agent_heard', $academyId, $desk)->whereNull('handled_at')->where('sent_at', '<=', Inbox::ts($now->subSeconds(20)));
            // The sales reps' shifts start and end outside the desk's hours: whoever is writing now
            // ("استلمت") is answered now. What nobody answered then waits for the desk to open.
            if ($open ? $heard->exists() : $desk === Desks::SALES && $heard->where('sent_at', '>=', Inbox::ts($now->subMinutes(30)))->exists()) {
                return 'REPLY';
            }
        }
        if (! $open) {
            return null;
        }
        // A look at one conversation does not stand in for the look at the whole desk.
        $wide = self::rows('crm_agent_runs', $academyId, $desk)->when($desk === Desks::SALES, fn ($q) => $q->where('trigger', '!=', 'FLAG'))->max('started_at');
        if ($wide === null || CarbonImmutable::parse((string) $wide)->lessThanOrEqualTo($now->subMinutes($state['every_minutes']))) {
            return 'PASS';
        }
        $flagged = $desk === Desks::SALES
            && ($lastAt === null || $lastAt->lessThanOrEqualTo($now->subMinutes(in_array($last->status, ['UNAVAILABLE', 'FAILED'], true) ? 30 : self::FLAG_REST_MINUTES)))
            && DB::table('crm_chats')->where('academy_id', $academyId)->whereNotNull('lead_id')
                ->where('flag_at', '>=', Inbox::ts($now->subHours(SalesAgentBrief::FLAG_HOURS)))->exists();

        return $flagged ? 'FLAG' : null;
    }

    /**
     * The one desk to look at on this minute, or null: a look somebody asked for first, else the
     * desk looked at longest ago, so a talkative group never starves the others. One look a minute
     * keeps the sweep short. Runs inside the academy's context.
     *
     * @return ?array{desk: string, trigger: string}
     */
    public static function next(string $academyId, CarbonImmutable $now): ?array
    {
        if (! self::ready() || ! Desks::on($academyId)) {
            return null;
        }
        $last = DB::table('crm_agent_runs')->where('academy_id', $academyId)->groupBy('desk')
            ->selectRaw('desk, max(started_at) as at')->pluck('at', 'desk');
        $due = [];
        foreach (Desks::DESKS as $desk) {
            $trigger = self::due($academyId, $desk, $now);
            if ($trigger !== null) {
                $due[] = ['desk' => $desk, 'trigger' => $trigger, 'rank' => [$trigger === 'MANUAL' ? 0 : 1, (string) ($last[$desk] ?? '')]];
            }
        }
        usort($due, fn (array $a, array $b): int => $a['rank'] <=> $b['rank']);

        return $due === [] ? null : ['desk' => $due[0]['desk'], 'trigger' => $due[0]['trigger']];
    }

    /**
     * One look at one desk. `$in` runs a closure inside the academy's context, each call its own
     * transaction: no transaction is held open while Claude is thinking.
     *
     * @param  callable(callable): mixed  $in
     * @return 'ran'|'quiet'|'unavailable'|'failed'|'off'
     */
    public function run(string $academyId, string $desk, string $trigger, callable $in, CarbonImmutable $now): string
    {
        $start = $in(function () use ($academyId, $desk, $trigger, $now): ?array {
            $state = self::state($academyId, $desk);
            if ($state === null || $state['blocked'] !== null) {
                return null;
            }
            if ($state['run_requested_at'] !== null) {
                self::patch($academyId, $desk, ['run_requested_at' => null]);
            }
            self::rows('crm_agent_actions', $academyId, $desk)->where('status', 'PENDING')
                ->where('created_at', '<', Inbox::ts($now->subHours(self::PROPOSAL_HOURS)))->update(['status' => 'EXPIRED']);
            // Yesterday evening's chatter is not answered this morning.
            self::rows('crm_agent_heard', $academyId, $desk)->whereNull('handled_at')
                ->where('sent_at', '<', Inbox::ts($now->subHours(self::HEARD_HOURS)))->update(['handled_at' => Inbox::ts($now)]);

            $standing = $this->budget->standing($academyId, $now);
            $model = AiBudget::modelFor($standing, self::FEATURES[$desk]);
            // Near the month's cap the cheapest model answers. It may still talk; the leads' records
            // are changed by the stronger one or not at all.
            if ($desk === Desks::SALES && ($model === null || $model === AiBudget::cheapestModel())) {
                $state['acts'] = false;
            }
            $brief = $desk === Desks::SALES
                ? (new SalesAgentBrief)->build($academyId, $state, $now, $trigger)
                : (new DeskAgentBrief)->build($academyId, $state, $now);
            $last = self::rows('crm_agent_runs', $academyId, $desk)->where('status', 'OK')->where('trigger', '!=', 'FLAG')->orderByDesc('started_at')->first();
            $busy = $last === null ? null : self::rows('crm_agent_runs', $academyId, $desk)->where('status', 'OK')->where('steps', '>', 0)->max('started_at');
            // The same picture as last time, looked at recently: nothing to think about.
            $quiet = $trigger === 'PASS' && $last !== null && $last->fingerprint === $brief->fingerprint
                && $busy !== null && CarbonImmutable::parse((string) $busy)->greaterThan($now->subMinutes(
                    InboxAlerts::daytime($now->setTimezone(Inbox::timezone($academyId)), $state['hours']) ? self::QUIET_MINUTES : self::NIGHT_QUIET_MINUTES,
                ));
            $capped = ! $quiet && $standing['state'] === 'capped';
            $model = $quiet ? null : $model;
            $runId = (string) Str::uuid7();
            DB::table('crm_agent_runs')->insert([
                'id' => $runId, 'academy_id' => $academyId, 'desk' => $desk, 'trigger' => $trigger, 'mode' => $state['mode'], 'fingerprint' => $brief->fingerprint,
                'status' => $quiet ? 'OK' : ($capped ? 'UNAVAILABLE' : 'RUNNING'),
                'model' => $model, 'started_at' => Inbox::ts($now), 'finished_at' => $quiet || $capped ? Inbox::ts($now) : null,
            ]);
            // Whose permissions the two talking desks look the system up with ({@see DeskAgentTools}).
            $ownerId = $desk === Desks::SALES ? null
                : DB::table('user_roles')->where('academy_id', $academyId)->where('role', 'ACADEMY_OWNER')->orderBy('user_id')->value('user_id');

            return [
                'state' => $state, 'brief' => $brief, 'run' => $runId, 'quiet' => $quiet, 'model' => $model, 'capped' => $capped,
                'listening' => match (true) {
                    $state['mode'] !== 'LIVE' => [],
                    $state['line_id'] === null => Assistant::listens($academyId),
                    default => self::listening($academyId, $state['line_id']),
                },
                'owner' => $ownerId !== null ? User::query()->find($ownerId) : null,
            ];
        });
        if ($start === null) {
            return 'off';
        }
        if ($start['state']['mode'] === 'LIVE') {
            // Said again at every look: a save made while the gateway was down still gets heard.
            $this->client->watchGroups((string) $start['state']['token'], $start['listening']);
        }
        if ($start['quiet']) {
            return 'quiet';
        }
        if ($start['capped']) {
            return 'unavailable';
        }

        $brief = $start['brief'];
        $tools = $brief instanceof SalesAgentBrief
            ? new SalesAgentTools($academyId, $start['run'], $start['state'], $brief, $in, $now, $this->client)
            : new DeskAgentTools($academyId, $start['run'], $start['state'], $brief, $in, $now, $this->client, $this->lookups, $start['owner']);
        $system = $desk === Desks::SALES ? SalesAgent::instructions() : DeskAgentPrompt::instructions($desk);
        $model = $start['model'] ?? AiBudget::cheapestModel();
        $messages = [['role' => 'user', 'content' => $brief->text]];
        $status = 'OK';
        $steps = 0;
        $summary = null;
        try {
            $definitions = $tools->definitions();
            for ($step = 1; $step <= self::STEPS; $step++) {
                $reply = $this->claude->message($model, $system, $messages, $definitions, self::TOKENS, 'medium', longRun: true);
                $steps = $step;
                $in(fn () => $this->budget->record($academyId, null, self::FEATURES[$desk], $model, $reply));
                if ($reply->stopReason !== 'tool_use' || $reply->toolCalls === []) {
                    $summary = mb_substr(trim($reply->text), 0, 600) ?: null;
                    break;
                }
                $results = [];
                foreach ($reply->toolCalls as $call) {
                    $ran = $tools->run($call['name'], $call['input']);
                    $results[] = ['type' => 'tool_result', 'toolUseID' => $call['id'], 'content' => $ran['content'], 'isError' => ! $ran['ok']];
                }
                if ($tools->summary !== null) {
                    break;
                }
                $messages[] = ['role' => 'assistant', 'content' => $reply->content];
                $messages[] = ['role' => 'user', 'content' => $results];
            }
        } catch (AiUnavailable $e) {
            Log::warning('desk agent: Claude unavailable', ['academy' => $academyId, 'desk' => $desk, 'reason' => $e->reason]);
            $status = 'UNAVAILABLE';
        } catch (Throwable $e) {
            Log::error('desk agent: a look failed', ['academy' => $academyId, 'desk' => $desk, 'err' => $e->getMessage()]);
            $status = 'FAILED';
        }

        $in(function () use ($academyId, $start, $brief, $status, $steps, $summary, $tools, $now): void {
            DB::table('crm_agent_runs')->where('id', $start['run'])->update([
                'status' => $status, 'steps' => $steps, 'summary' => $tools->summary ?? $summary, 'finished_at' => DB::raw('now()'),
            ]);
            // What the team typed is answered once. A look that could not be had (Claude was not
            // reachable) leaves it waiting; one that broke half-way does not get the same messages
            // again, so a message that breaks a look cannot break every look after it.
            if ($status !== 'UNAVAILABLE' && $brief->messages !== []) {
                DB::table('crm_agent_heard')->where('academy_id', $academyId)
                    ->whereIn('id', array_map(fn (object $m): string => (string) $m->id, array_values($brief->messages)))
                    ->update(['handled_at' => Inbox::ts($now)]);
            }
            // The same for what a conversation was flagged with: looked at once, spoken of or not.
            foreach ($status !== 'UNAVAILABLE' && $brief instanceof SalesAgentBrief ? $brief->flagged : [] as $chatId => $flag) {
                $row = DB::table('crm_chats')->where('id', $chatId)->lockForUpdate()->first(['flags', 'flag_at']);
                $flags = json_decode((string) ($row->flags ?? '{}'), true) ?: [];
                foreach (array_keys($flag['kinds']) as $kind) {
                    if (isset($flags[$kind])) {
                        $flags[$kind]['done'] = true;
                    }
                }
                $left = array_filter($flags, fn (array $f): bool => ! ($f['done'] ?? false)) !== [];
                DB::table('crm_chats')->where('id', $chatId)->update(['flags' => json_encode((object) $flags), 'flag_at' => $left ? $row->flag_at : null]);
            }
        });

        return match ($status) {
            'OK' => 'ran', 'UNAVAILABLE' => 'unavailable', default => 'failed',
        };
    }
}
