<?php

declare(strict_types=1);

namespace App\Services\Whatsapp;

use App\Models\User;
use App\Services\Ai\AiBudget;
use App\Services\Ai\AiUnavailable;
use App\Services\Ai\AssistantTools;
use App\Services\Ai\Claude;
use App\Services\Ai\OwnerAutomation;
use App\Services\Crm\Inbox;
use App\Services\Crm\InboxAlerts;
use App\Services\Crm\SalesAgent;
use App\Services\Crm\SalesAgentBrief;
use App\Services\Crm\SalesAgentTools;
use App\Services\Crm\SalesSections;
use App\Services\Crm\UrgentMatters;
use App\Support\LeadWork;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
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
 * The sales desk may have more than one group: a section with a WhatsApp group of its own is a SCOPE
 * of the desk ({@see SalesSections}), looked at by itself, with its own leads, limits and memory, and
 * spoken to on its own group only. What is another desk's work is passed to it ({@see Handovers}).
 *
 *   • {@see next()} — on the minute sweep: which desk (and scope) to look at, if any. Every N minutes in
 *     working hours (at any hour when the desks never close), at once when the team typed something
 *     for it on the group ({@see HeardTriage}), when the owner pressed "look now", when another desk
 *     passed it something, or (sales) when a conversation's reading says something on our side needs
 *     putting right.
 *   • {@see run()} — one look. Nothing changed since the last one → no call to Claude at all.
 *   • {@see heard()} / {@see overheard()} — what the team types on the group, kept for the next look.
 *
 * A dry run (the default) sends nothing and changes nothing: the log shows what it would have
 * said, and to whom. Live needs a linked number and a group to talk on. Each talks from the number
 * chosen for its desk, or from the academy's own when none is (or the chosen one dropped). None
 * ever writes to a customer.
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

    /**
     * People write in bursts, a line at a time. It answers once the group has been quiet this long,
     * so three lines get one look and one answer…
     */
    private const REPLY_QUIET_SECONDS = 45;

    /** …or once what was typed for it has waited this long, however much is still being written. */
    private const REPLY_AT_MOST_SECONDS = 150;

    /** On a desk that never closes, what was said this long ago is still remembered after midnight. */
    private const REMEMBERS_HOURS = 12;

    /** A message from the team nobody could look at for this long is let go. */
    private const HEARD_HOURS = 12;

    /** A proposal nobody answered stops waiting. */
    private const PROPOSAL_HOURS = 24;

    /** A group whose look is this late no longer waits behind the ones where people are writing. */
    private const STARVED_MINUTES = 10;

    /** The team's messages shown in one look, and what else they said to each other. */
    private const TYPED = 20;

    private const CHATTER = 15;

    private static bool $ready = false;

    private static bool $scoped = false;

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

    /** And whose group of the desk's it is? Until then it listens, and looks at nothing. */
    public static function scoped(): bool
    {
        return self::$scoped = self::$scoped || (self::ready() && Schema::hasColumn('crm_agent_runs', 'scope'));
    }

    /**
     * One desk's rows of `crm_agent_runs`, `crm_agent_actions` or `crm_agent_heard`; with a scope,
     * that part of the desk's alone (`crm_agent_heard` names its group instead).
     */
    public static function rows(string $table, string $academyId, string $desk, ?string $scope = null): Builder
    {
        $rows = DB::table($table)->where('academy_id', $academyId);

        return match (true) {
            self::ready() => $rows->where('desk', $desk)->when($scope !== null && self::scoped(), fn ($q) => $q->where('scope', $scope)),
            $desk === Desks::SALES => $rows,
            default => $rows->whereRaw('false'),
        };
    }

    /**
     * The parts of a desk its assistant looks at one by one: '' is the desk itself, with its main
     * group; a sales section with a group of its own is named by its code.
     *
     * @return list<string>
     */
    public static function scopes(string $academyId, string $desk): array
    {
        return $desk !== Desks::SALES || ! self::scoped() ? ['']
            : ['', ...array_map('strval', array_keys(SalesSections::own($academyId, SalesSections::main($academyId))))];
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
     * `blocked` says why it cannot run although it is on. For a part of the sales desk, `sections`
     * are the ones it has; for the main one `except` are those that have a group of their own, and
     * `label` names its sections when there is more than one group. Runs inside the academy's context.
     *
     * @return ?array{desk: string, scope: string, sections: list<string>, except: list<string>, label: ?string,
     *     enabled: bool, mode: string, acts: bool, every_minutes: int, per_day: int, per_person_daily: int, instructions: string,
     *     run_requested_at: ?string, token: ?string, line_id: ?string, group_jid: ?string, group_name: ?string,
     *     hours: array{from: string, to: string, all_day: bool}, blocked: ?string}
     */
    public static function state(string $academyId, string $desk, string $scope = ''): ?array
    {
        if (! self::ready() || ! Desks::on($academyId)) {
            return null;
        }
        $raw = DB::table('whatsapp_desks')->where('academy_id', $academyId)->where('desk', $desk)->value('options');
        $options = self::options(is_string($raw) ? (json_decode($raw, true)['agent'] ?? null) : null, $desk);
        if (! $options['enabled']) {
            return null;
        }
        // The number the owner chose for the desk; the academy's own when none is chosen, or while
        // the chosen one is down.
        $sender = Desks::sender($academyId, $desk);
        $token = $sender['token'] ?? Desks::ownToken($academyId);
        $group = $options['group_id'] !== null
            ? DB::table('whatsapp_groups')->where('id', $options['group_id'])->where('academy_id', $academyId)->where('desk', $desk)
                ->where('kind', '!=', 'DIRECT')->where('is_active', true)->first(['jid', 'name', 'label'])
            : null;
        $own = $desk === Desks::SALES && self::scoped() ? SalesSections::own($academyId, SalesSections::main($academyId)) : [];
        if ($scope !== '') {
            if (! isset($own[$scope])) {
                return null; // the section shares the main group now, or is gone
            }
            // A group switched off on the page is not written to, whoever's it is.
            $off = DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('jid', $own[$scope]['jid'])->where('is_active', false)->exists();
            $group = $off ? null : (object) ['jid' => $own[$scope]['jid'], 'name' => $own[$scope]['name'], 'label' => null];
        }
        $except = $scope !== '' ? [] : array_merge(...array_values(array_map(fn (array $s): array => $s['sections'], $own)));
        $settings = Inbox::settings($academyId);

        return [
            ...$options,
            'desk' => $desk,
            'scope' => $scope,
            'sections' => $scope !== '' ? $own[$scope]['sections'] : [],
            'except' => $except,
            'label' => match (true) {
                $scope !== '' => $own[$scope]['label'],
                $own === [] => null,
                default => collect(LeadWork::departments($academyId))->reject(fn (array $d): bool => in_array($d['code'], $except, true))->pluck('name')->implode('، ') ?: null,
            },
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
     * Tell the gateway which groups the desk's number listens in: its assistant's. An assistant may
     * talk from the academy's own number, whose list it shares with the other desks' and with the
     * WhatsApp assistant. Called whenever the desk's choices are saved. Runs inside the academy's context.
     */
    public function listen(string $academyId, string $desk): void
    {
        if (! self::ready()) {
            return;
        }
        $own = Desks::ownToken($academyId);
        if ($own !== null) {
            $this->client->watchGroups($own, Assistant::listens($academyId));
        }
        $sender = Desks::sender($academyId, $desk);
        if ($sender !== null) {
            $this->client->watchGroups($sender['token'], self::listening($academyId, $sender['line_id']));
        }
    }

    /**
     * The groups to listen in on the ACADEMY'S OWN number: those of the assistants that talk from
     * it. Empty for every academy without the feature, and when each desk has a number of its own.
     *
     * @return list<string>
     */
    public static function ownGroups(string $academyId): array
    {
        return self::listening($academyId, null);
    }

    /**
     * The groups one sending number (null = the academy's own) listens in. Several desks may send
     * from the same number, and the gateway keeps the last list it was told: so it is always told
     * all of them.
     *
     * @return list<string>
     */
    private static function listening(string $academyId, ?string $lineId): array
    {
        $jids = [];
        foreach (Desks::DESKS as $desk) {
            foreach (self::scopes($academyId, $desk) as $scope) {
                $state = self::state($academyId, $desk, $scope);
                if ($state !== null && self::listens($state) && $state['line_id'] === $lineId) {
                    $jids[] = (string) $state['group_jid'];
                }
            }
        }

        return array_values(array_unique($jids));
    }

    /**
     * Does this assistant hear what its team types? Live, always. In a dry run the supervision and
     * payments ones do too, so the log shows what they would have answered; the sales one's reads
     * no group.
     *
     * @param  array{desk: string, mode: string, blocked: ?string, token: ?string, group_jid: ?string}  $state
     */
    private static function listens(array $state): bool
    {
        return $state['blocked'] === null && $state['token'] !== null && $state['group_jid'] !== null
            && ($state['mode'] === 'LIVE' || $state['desk'] !== Desks::SALES);
    }

    // ── who is waiting ───────────────────────────────────────────────────────

    /** A wait is read this long before the desk's first alert would go, and never sooner than two minutes in. */
    private const READ_AHEAD_MINUTES = 5;

    /** A look for a fresh wait follows the last look no sooner than this. */
    private const READ_REST_MINUTES = 10;

    /** The first alert is held for the look this long at most: an assistant that is down hides nobody. */
    public const HOLD_MINUTES = 30;

    /**
     * Does this assistant read who is waiting before the desk's alerts tell the team? The supervision
     * and the payments ones, once live: they take a closing "thanks" off the waiting list
     * ({@see DeskAgentTools}). A dry run changes nothing, so the alerts go as they always did.
     *
     * @param  array{desk: string, mode: string, blocked: ?string}  $state
     */
    public static function reads(array $state): bool
    {
        return $state['desk'] !== Desks::SALES && $state['mode'] === 'LIVE' && $state['blocked'] === null && self::scoped();
    }

    /** Is there a wait on the desk's numbers that no look has read, and that the team is about to be told of? */
    private static function unread(string $academyId, string $desk, CarbonImmutable $looked, CarbonImmutable $now): bool
    {
        if ($looked->greaterThan($now->subMinutes(self::READ_REST_MINUTES))) {
            return false;
        }
        $reply = Desks::replyRules($academyId, Inbox::settings($academyId))[$desk]['reply_minutes'];

        return InboxAlerts::waiting($academyId, $desk)->where('c.alerts', 0)
            ->where('c.waiting_since', '<=', Inbox::ts($now->subMinutes(max(2, $reply - self::READ_AHEAD_MINUTES))))
            // They write in bursts: read once they have finished.
            ->where('c.last_at', '<=', Inbox::ts($now->subMinutes(2)))->where('c.last_at', '>', Inbox::ts($looked))->exists();
    }

    /**
     * For each desk whose assistant reads its waits ({@see reads}): when its last finished look began,
     * or null when it never looked. Runs inside the academy's context.
     *
     * @return array<string, ?CarbonImmutable>
     */
    public static function readers(string $academyId): array
    {
        $out = [];
        foreach ([Desks::SUPERVISION, Desks::PAYMENTS] as $desk) {
            $state = self::ready() && Desks::on($academyId) ? self::state($academyId, $desk) : null;
            if ($state === null || ! self::reads($state)) {
                continue;
            }
            $at = self::rows('crm_agent_runs', $academyId, $desk)->where('status', 'OK')->max('started_at');
            $out[$desk] = $at !== null ? CarbonImmutable::parse((string) $at) : null;
        }

        return $out;
    }

    // ── what the team types ──────────────────────────────────────────────────

    /**
     * A text typed in an assistant's group, on the number it talks from: the desk's (the gateway's
     * `message.inbound` with that line's id) or, with no line, the academy's own. Runs inside the
     * academy's context.
     *
     * @param  array<string, mixed>  $data
     */
    public static function heard(string $academyId, ?string $lineId, array $data, CarbonImmutable $now): void
    {
        $state = self::stateOfGroup($academyId, (string) ($data['group'] ?? ''));
        if ($state === null || ! self::listens($state) || $state['line_id'] !== $lineId) {
            return;
        }
        self::keep($academyId, $state, $data, (string) ($data['from'] ?? ''), null, $now);
    }

    /**
     * The same, in a dry run: the number it will talk from may not be in the group yet, but a
     * read-only number of one of its people may be, and what that number sees is enough to show what
     * the assistant would have answered. Supervision and payments only; the sales assistant's dry
     * run reads no group. Runs inside the academy's context.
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

    /** The assistant whose group this is ({@see state()}), or null. A group belongs to one desk only. */
    public static function stateOfGroup(string $academyId, string $jid): ?array
    {
        if ($jid === '' || ! self::ready() || ! Desks::on($academyId)) {
            return null;
        }
        $desk = DB::table('whatsapp_groups')->where('academy_id', $academyId)->where('jid', $jid)->value('desk');
        // A section's group may have been chosen on the sales page, without a row of its own here.
        foreach ($desk === null || $desk === Desks::SALES ? self::scopes($academyId, Desks::SALES) : [''] as $scope) {
            $state = in_array($desk ?? Desks::SALES, Desks::DESKS, true) ? self::state($academyId, $desk ?? Desks::SALES, $scope) : null;
            if ($state !== null && (string) $state['group_jid'] === $jid) {
                return $state;
            }
        }

        return null;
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
        // Who the message tags, when the gateway says: a tag of a colleague is a word to that colleague
        // (shown at the next look like the rest of their talk), a tag of this number is a word to the
        // assistant. An answer to a message keeps to the sorting: it may be an answer to the assistant's.
        $triage = match (true) {
            ! self::scoped() => [],
            ($data['tagged'] ?? null) === 'me' => ['triage' => 'FOR'],
            ($data['tagged'] ?? null) === 'others' && $quoted === '' => ['triage' => 'CHAT'],
            default => [],
        };
        DB::table('crm_agent_heard')->insertOrIgnore($triage + [
            'id' => (string) Str::uuid7(), 'academy_id' => $academyId, 'desk' => $state['desk'], 'wa_id' => $waId, 'group_jid' => (string) $state['group_jid'],
            'from_phone' => $phone, 'from_name' => mb_substr(trim((string) ($data['name'] ?? '')), 0, 80) ?: null, 'user_id' => $userId,
            'text' => mb_substr($text, 0, 2000), 'quoted_wa_id' => $quoted !== '' ? mb_substr($quoted, 0, 120) : null,
            'sent_at' => Inbox::ts($sentAt->greaterThan($now) ? $now : $sentAt),
        ]);
    }

    /**
     * What the team typed on this group and no look dealt with yet, oldest first: everything meant
     * for the assistant, and the last of what they said to each other (`triage` CHAT).
     *
     * @param  array{desk: string, group_jid: ?string}  $state
     * @return Collection<int, object>
     */
    public static function typed(string $academyId, array $state, CarbonImmutable $now): Collection
    {
        $new = fn (): Builder => self::rows('crm_agent_heard', $academyId, $state['desk'])->where('group_jid', (string) $state['group_jid'])
            ->whereNull('handled_at')->where('sent_at', '<=', Inbox::ts($now));
        if (! self::scoped()) {
            return $new()->orderBy('sent_at')->limit(self::TYPED)->get();
        }

        return $new()->whereRaw("triage is distinct from 'CHAT'")->orderBy('sent_at')->limit(self::TYPED)->get()
            ->concat($new()->where('triage', 'CHAT')->orderByDesc('sent_at')->limit(self::CHATTER)->get())
            ->sortBy(fn (object $m): string => CarbonImmutable::parse((string) $m->sent_at)->format('U.u'))->values();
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
     * @return 'MANUAL'|'REPLY'|'HANDOVER'|'PASS'|'FLAG'|null
     */
    public static function due(string $academyId, string $desk, CarbonImmutable $now, string $scope = ''): ?string
    {
        $state = self::state($academyId, $desk, $scope);
        if ($state === null || $state['blocked'] !== null || ! self::scoped() || ($desk === Desks::SALES && ! SalesAgent::ready())) {
            return null;
        }
        $last = self::rows('crm_agent_runs', $academyId, $desk, $scope)->orderByDesc('started_at')->first();
        $lastAt = $last !== null ? CarbonImmutable::parse((string) $last->started_at) : null;
        // One at a time; a look that died is forgotten after ten minutes.
        if ($last !== null && $last->status === 'RUNNING' && $lastAt->greaterThan($now->subMinutes(10))) {
            return null;
        }
        // Asked for once, for every group the desk has: each looks, then the asking is done with.
        if ($state['run_requested_at'] !== null
            && ($lastAt === null || $lastAt->lessThan(CarbonImmutable::parse($state['run_requested_at'])) || count(self::scopes($academyId, $desk)) === 1)) {
            return 'MANUAL';
        }
        $open = InboxAlerts::open($now->setTimezone(Inbox::timezone($academyId)), $state['hours']);
        // A model that could not be reached is not asked again every minute.
        $rested = $lastAt === null || $lastAt->lessThanOrEqualTo($now->subMinutes(in_array($last->status, ['UNAVAILABLE', 'FAILED'], true) ? 5 : 1));
        // In a dry run nobody on the group is waiting for it: what they typed keeps until the next look.
        if ($rested && $state['mode'] === 'LIVE') {
            // What is only colleagues talking waits for the next look; what nobody could sort does not.
            $typed = fn (): Builder => self::rows('crm_agent_heard', $academyId, $desk)->where('group_jid', (string) $state['group_jid'])
                ->where('sent_at', '<=', Inbox::ts($now));
            $heard = $typed()->whereNull('handled_at')
                ->where(fn ($q) => $q->where('triage', 'FOR')
                    ->orWhere(fn ($w) => $w->whereNull('triage')->where('sent_at', '<=', Inbox::ts($now->subMinutes(HeardTriage::GIVE_UP_MINUTES)))));
            // Somebody still typing is let finish: one look for all of it. Not for ever.
            $first = (clone $heard)->min('sent_at');
            $writing = $first !== null && CarbonImmutable::parse((string) $first)->greaterThan($now->subSeconds(self::REPLY_AT_MOST_SECONDS))
                && $typed()->where('sent_at', '>', Inbox::ts($now->subSeconds(self::REPLY_QUIET_SECONDS)))->exists();
            // The sales reps' shifts start and end outside the desk's hours: whoever is writing now
            // ("استلمت") is answered now. What nobody answered then waits for the desk to open.
            if (! $writing && ($open ? $first !== null : $desk === Desks::SALES && $heard->where('sent_at', '>=', Inbox::ts($now->subMinutes(30)))->exists())) {
                return 'REPLY';
            }
        }
        if (! $open) {
            return null;
        }
        if ($rested && $state['mode'] === 'LIVE' && Handovers::waiting($academyId, $desk, $scope)->isNotEmpty()) {
            return 'HANDOVER';
        }
        // A look at one conversation does not stand in for the look at the whole desk.
        $wide = self::rows('crm_agent_runs', $academyId, $desk, $scope)->when($desk === Desks::SALES, fn ($q) => $q->where('trigger', '!=', 'FLAG'))->max('started_at');
        if ($wide === null || CarbonImmutable::parse((string) $wide)->lessThanOrEqualTo($now->subMinutes($state['every_minutes']))) {
            return 'PASS';
        }
        // Somebody wrote on the desk's number and no look has read it: it is read before the team would
        // be told they are waiting, so a closing "thanks" is not announced as a wait ({@see reads}).
        if ($rested && self::reads($state) && self::unread($academyId, $desk, CarbonImmutable::parse((string) $wide), $now)) {
            return 'PASS';
        }
        // A customer who wants to pay, or cannot get into a lesson, does not wait for the rest between two looks.
        if ($rested && $desk === Desks::SALES && UrgentMatters::unseen($academyId, $state)) {
            return 'FLAG';
        }
        $flagged = $desk === Desks::SALES
            && ($lastAt === null || $lastAt->lessThanOrEqualTo($now->subMinutes(in_array($last->status, ['UNAVAILABLE', 'FAILED'], true) ? 30 : self::FLAG_REST_MINUTES)))
            && SalesSections::within(DB::table('crm_chats as c')->join('crm_leads as l', 'l.id', '=', 'c.lead_id')->where('c.academy_id', $academyId)
                ->where('c.flag_at', '>=', Inbox::ts($now->subHours(SalesAgentBrief::FLAG_HOURS)))
                // Read while the customer still waits, it is looked at once it is quiet: they may be putting it right.
                ->when(UrgentMatters::on($academyId), fn ($q) => $q->where('c.last_at', '<=', Inbox::ts($now->subMinutes(InboxAlerts::QUIET_MINUTES)))), $state)->exists();

        return $flagged ? 'FLAG' : null;
    }

    /**
     * The one group to look at on this minute, or null: a look somebody asked for first, then
     * people waiting for an answer, else the group looked at longest ago. A look that is well
     * overdue goes with the answers, so a talkative group never starves the others. One look a
     * minute keeps the sweep short. Runs inside the academy's context.
     *
     * @return ?array{desk: string, scope: string, trigger: string}
     */
    public static function next(string $academyId, CarbonImmutable $now): ?array
    {
        if (! self::scoped() || ! Desks::on($academyId)) {
            return null;
        }
        $last = DB::table('crm_agent_runs')->where('academy_id', $academyId)->groupBy('desk', 'scope')
            ->selectRaw("desk || ':' || scope as part, max(started_at) as at")->pluck('at', 'part');
        $due = [];
        foreach (Desks::DESKS as $desk) {
            foreach (self::scopes($academyId, $desk) as $scope) {
                $trigger = self::due($academyId, $desk, $now, $scope);
                if ($trigger === null) {
                    continue;
                }
                $at = (string) ($last[$desk.':'.$scope] ?? '');
                $state = self::state($academyId, $desk, $scope);
                $every = $state['every_minutes'] ?? self::DEFAULTS['every_minutes'];
                $overdue = $at === '' || CarbonImmutable::parse($at)->lessThanOrEqualTo($now->subMinutes($every + self::STARVED_MINUTES));
                $due[] = ['desk' => $desk, 'scope' => $scope, 'trigger' => $trigger, 'rank' => [match (true) {
                    $trigger === 'MANUAL' => 0,
                    in_array($trigger, ['REPLY', 'HANDOVER'], true) || $overdue || ($desk === Desks::SALES && $state !== null && UrgentMatters::unseen($academyId, $state)) => 1,
                    default => 2,
                }, $at]];
            }
        }
        usort($due, fn (array $a, array $b): int => $a['rank'] <=> $b['rank']);

        return $due === [] ? null : ['desk' => $due[0]['desk'], 'scope' => $due[0]['scope'], 'trigger' => $due[0]['trigger']];
    }

    /** Has another group of this desk still to look since the owner pressed "look now"? */
    private static function othersAsked(string $academyId, string $desk, string $scope, string $asked): bool
    {
        foreach (array_diff(self::scopes($academyId, $desk), [$scope]) as $other) {
            $state = self::state($academyId, $desk, $other);
            $at = self::rows('crm_agent_runs', $academyId, $desk, $other)->max('started_at');
            if ($state !== null && $state['blocked'] === null && ($at === null || CarbonImmutable::parse((string) $at)->lessThan(CarbonImmutable::parse($asked)))) {
                return true;
            }
        }

        return false;
    }

    /**
     * One look at one desk, or at one section of it. `$in` runs a closure inside the academy's
     * context, each call its own transaction: no transaction is held open while Claude is thinking.
     *
     * @param  callable(callable): mixed  $in
     * @return 'ran'|'quiet'|'unavailable'|'failed'|'off'
     */
    public function run(string $academyId, string $desk, string $trigger, callable $in, CarbonImmutable $now, string $scope = ''): string
    {
        $start = $in(function () use ($academyId, $desk, $scope, $trigger, $now): ?array {
            $state = self::state($academyId, $desk, $scope);
            if ($state === null || $state['blocked'] !== null || ! self::scoped()) {
                return null;
            }
            if ($state['run_requested_at'] !== null && ! self::othersAsked($academyId, $desk, $scope, $state['run_requested_at'])) {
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
            $last = self::rows('crm_agent_runs', $academyId, $desk, $scope)->where('status', 'OK')->where('trigger', '!=', 'FLAG')->orderByDesc('started_at')->first();
            $busy = $last === null ? null : self::rows('crm_agent_runs', $academyId, $desk, $scope)->where('status', 'OK')->where('steps', '>', 0)->max('started_at');
            // The same picture as last time, looked at recently: nothing to think about.
            $daytime = InboxAlerts::daytime($now->setTimezone(Inbox::timezone($academyId)), $state['hours']);
            $quiet = $trigger === 'PASS' && $last !== null && $last->fingerprint === $brief->fingerprint
                && $busy !== null && CarbonImmutable::parse((string) $busy)->greaterThan($now->subMinutes($daytime ? self::QUIET_MINUTES : self::NIGHT_QUIET_MINUTES));
            $capped = ! $quiet && $standing['state'] === 'capped';
            $model = $quiet ? null : $model;
            $runId = (string) Str::uuid7();
            DB::table('crm_agent_runs')->insert([
                'id' => $runId, 'academy_id' => $academyId, 'desk' => $desk, 'scope' => $scope, 'trigger' => $trigger, 'mode' => $state['mode'], 'fingerprint' => $brief->fingerprint,
                'status' => $quiet ? 'OK' : ($capped ? 'UNAVAILABLE' : 'RUNNING'),
                'model' => $model, 'started_at' => Inbox::ts($now), 'finished_at' => $quiet || $capped ? Inbox::ts($now) : null,
            ]);
            // Whose permissions the two talking desks look the system up with ({@see DeskAgentTools}).
            $ownerId = $desk === Desks::SALES ? null
                : DB::table('user_roles')->where('academy_id', $academyId)->where('role', 'ACADEMY_OWNER')->orderBy('user_id')->value('user_id');

            return [
                'state' => $state, 'brief' => $brief, 'run' => $runId, 'quiet' => $quiet, 'model' => $model, 'capped' => $capped,
                // In the day a look follows another within the hour: the instructions stay in Claude's cache.
                'hourly' => $daytime,
                'listening' => match (true) {
                    ! self::listens($state) => null,
                    $state['line_id'] === null => Assistant::listens($academyId),
                    default => self::listening($academyId, $state['line_id']),
                },
                'owner' => $ownerId !== null ? User::query()->find($ownerId) : null,
            ];
        });
        if ($start === null) {
            return 'off';
        }
        if ($start['listening'] !== null) {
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
        $system = $desk === Desks::SALES
            ? SalesAgent::instructions(OwnerAutomation::feature($academyId, 'voice'), OwnerAutomation::feature($academyId, 'evidence'))
            : DeskAgentPrompt::instructions($desk);
        if ($desk === Desks::SALES && OwnerAutomation::enabled($academyId)) {
            $system .= "\n".OwnerAutomation::COACHING;
        }
        $model = $start['model'] ?? AiBudget::cheapestModel();
        $messages = [['role' => 'user', 'content' => $brief->text]];
        $status = 'OK';
        $steps = 0;
        $summary = null;
        try {
            $definitions = $tools->definitions();
            $complex = $trigger === 'FLAG' || $trigger === 'HANDOVER'
                || ($brief instanceof SalesAgentBrief && ($brief->flagged !== [] || $brief->proposals !== []));
            $client = OwnerAutomation::forTask($this->claude, $academyId, self::FEATURES[$desk], incoming: $brief->messages, complex: $complex);
            for ($step = 1; $step <= self::STEPS; $step++) {
                $reply = $client->message($model, $system, $messages, $definitions, self::TOKENS, 'medium', longRun: true, hourly: $start['hourly']);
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

        $lastModel = isset($reply) ? $reply->recordedModel($model) : $model;
        $in(function () use ($academyId, $desk, $trigger, $start, $brief, $status, $steps, $summary, $tools, $now, $lastModel): void {
            DB::table('crm_agent_runs')->where('id', $start['run'])->update([
                'model' => $lastModel,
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
            // What the team said to each other was news for this look only, shown or too old to be.
            if ($status !== 'UNAVAILABLE' && $trigger !== 'FLAG') {
                self::rows('crm_agent_heard', $academyId, $desk)->where('group_jid', (string) $start['state']['group_jid'])->whereNull('handled_at')
                    ->where('triage', 'CHAT')->where('sent_at', '<=', Inbox::ts($now))->update(['handled_at' => Inbox::ts($now)]);
                Handovers::shown($academyId, $brief->handovers, $now);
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
            // Something urgent it read about and did not tell is not urgent. What it could not deliver is.
            if ($status === 'OK' && $brief instanceof SalesAgentBrief && $tools instanceof SalesAgentTools && ! $tools->undelivered()) {
                UrgentMatters::judged($academyId, array_keys(array_filter($brief->flagged, fn (array $f): bool => array_key_exists(UrgentMatters::FLAG, $f['kinds']))), $now);
            }
            // The list was read: each lead on it has had its turn.
            if ($status === 'OK' && $steps > 0 && $brief instanceof SalesAgentBrief && $start['state']['mode'] === 'LIVE' && $trigger !== 'FLAG') {
                $brief->covered($academyId, (string) $start['state']['scope'], $now);
            }
        });

        return match ($status) {
            'OK' => 'ran', 'UNAVAILABLE' => 'unavailable', default => 'failed',
        };
    }
}
