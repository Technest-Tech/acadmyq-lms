<?php

declare(strict_types=1);

namespace App\Services\Crm;

use App\Services\Whatsapp\Desks;
use App\Services\Whatsapp\TeamMessage;
use App\Services\Whatsapp\WasenderClient;
use App\Services\Whatsapp\WhatsAppSender;
use App\Support\AcademyUrl;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\LeadWork;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * The sales desk's reminder (Ahmed 2026-12-20): at the hours the academy picked, its own WhatsApp
 * number tells the sales group who is waiting — the ones the desk forgets:
 *
 *   • a payment link was sent and nothing came back,
 *   • the trial lesson is over and nobody asked how it went,
 *   • "we'll get back to you" and the day they named has passed,
 *   • somebody talked to them, or tried and got no answer, and the day to call again has passed,
 *   • a new lead nobody has answered,
 *
 * and, as one count, every other follow-up that is late. A lead is "late" by the same rule as the
 * queue's red marker ({@see LeadWork::due}), so the group and the page never disagree.
 *
 * Each section is told in its own group about its own leads; the academy's general group gets the
 * leads of no section and of a section without a group. Only staff groups are written to: nothing
 * here ever messages a lead.
 */
final class LeadReminders
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    /** An hour missed (number off, server down) is still sent this long after. */
    private const WINDOW_MINUTES = 60;

    /** Names listed under one heading; the rest is a count. */
    private const PER_SECTION = 12;

    /** Leads read for one group: past this the list is no use in a chat anyway. */
    private const READ_LIMIT = 400;

    public const DEFAULT_TIMES = ['09:00', '14:00', '19:00'];

    /** Heading → words, in the order they are sent. */
    private const HEADINGS = [
        'payment' => 'اتبعتلهم رابط الدفع ولسه مدفعوش',
        'trial' => 'خلصوا التجريبي ومحتاجين متابعة',
        'later' => 'قالوا هنرد عليكم وميعادهم عدى',
        'talked' => 'اتكلمنا معاهم وميعاد متابعتهم عدى',
        'no_reply' => 'مردوش علينا ومحتاجين محاولة تانية',
        'new' => 'ليدز جديدة محدش رد عليها',
    ];

    public function __construct(
        private readonly WasenderClient $client,
        private readonly WhatsAppSender $sender,
    ) {}

    /** @return array{enabled: bool, times: list<string>, group_jid: ?string, group_name: ?string} */
    public static function settings(string $academyId): array
    {
        $raw = (array) json_decode((string) (DB::table('crm_settings')->where('academy_id', $academyId)->value('reminders') ?? '{}'), true);

        return [
            'enabled' => (bool) ($raw['enabled'] ?? false),
            'times' => array_values(array_filter((array) ($raw['times'] ?? self::DEFAULT_TIMES), fn ($t): bool => is_string($t) && preg_match('/^\d{2}:\d{2}$/', $t) === 1)),
            'group_jid' => isset($raw['group_jid']) && $raw['group_jid'] !== '' ? (string) $raw['group_jid'] : null,
            'group_name' => isset($raw['group_name']) && $raw['group_name'] !== '' ? (string) $raw['group_name'] : null,
        ];
    }

    /**
     * One sweep (every minute): each academy whose reminder hour has come and has not had it yet.
     *
     * @return array<string, int> academy id → messages sent
     */
    public function runDue(?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $sent = [];
        foreach (DB::select('select app.crm_reminder_academies() as id') as $r) {
            $academyId = (string) $r->id;
            try {
                $n = Tenancy::withContext(
                    new AuthContext(userId: self::SYSTEM_USER_ID, academyId: $academyId, role: 'SUPER_ADMIN', permissions: []),
                    fn (): int => $this->runDueFor($academyId, $now),
                );
                if ($n > 0) {
                    $sent[$academyId] = $n;
                }
            } catch (Throwable $e) {
                // One academy's trouble never stops the others' reminders.
                Log::error('crm reminders sweep failed', ['academy' => $academyId, 'err' => $e->getMessage()]);
            }
        }

        return $sent;
    }

    private function runDueFor(string $academyId, CarbonImmutable $now): int
    {
        $settings = self::settings($academyId);
        if (! $settings['enabled'] || ! Entitlement::hasCapability($academyId, 'crm')) {
            return 0;
        }
        $local = $now->setTimezone($this->timezone($academyId));
        $sent = 0;
        foreach ($settings['times'] as $time) {
            $slot = $local->setTimeFromTimeString($time.':00');
            if ($local->lessThan($slot) || $local->greaterThanOrEqualTo($slot->addMinutes(self::WINDOW_MINUTES))) {
                continue;
            }
            $sent += $this->send($academyId, $now, $local->format('Y-m-d').':'.$time)['sent'];
        }

        return $sent;
    }

    /**
     * Send the reminder now, whatever the hour. Runs inside the caller's tenant context.
     *
     * @return array{sent: int, groups: int, leads: int, error: ?string}
     */
    public function sendNow(string $academyId, CarbonImmutable $now): array
    {
        return $this->send($academyId, $now, null);
    }

    /**
     * @param  ?string  $slot  the day and hour this send stands for; with it, each group is told once
     * @return array{sent: int, groups: int, leads: int, error: ?string}
     */
    private function send(string $academyId, CarbonImmutable $now, ?string $slot): array
    {
        $targets = $this->targets($academyId);
        if ($targets === []) {
            return ['sent' => 0, 'groups' => 0, 'leads' => 0, 'error' => 'no_group'];
        }
        $token = $this->sender->tokenFor($academyId, Desks::SALES);
        $tz = $this->timezone($academyId);
        $out = ['sent' => 0, 'groups' => 0, 'leads' => 0, 'error' => $token === null ? 'not_connected' : null];

        foreach ($targets as $target) {
            $key = $slot === null ? null : $slot.':'.$target['jid'];
            $row = [
                'academy_id' => $academyId, 'dedupe_key' => $key, 'target' => $target['jid'],
                'department' => $target['label'], 'status' => 'CLAIMED', 'created_at' => $now->format('Y-m-d H:i:s.uP'),
            ];
            if ($key !== null && DB::table('crm_reminder_log')->insertOrIgnore($row) === 0) {
                continue; // this group already had this hour
            }
            $claim = fn () => DB::table('crm_reminder_log')->where('academy_id', $academyId)->where('dedupe_key', $key);
            $settle = function (array $values) use ($key, $claim, $row): void {
                $key === null ? DB::table('crm_reminder_log')->insert($values + $row) : $claim()->update($values);
            };

            $leads = $this->late($academyId, $target['departments'], $target['unfiled'], $now, $tz, $target['everything'] ?? false, $target['assignee'] ?? null);
            if ($leads->isEmpty()) {
                $settle(['status' => 'EMPTY']);

                continue;
            }
            $body = $this->compose($academyId, $target['label'], $leads, $now, $tz);
            if ($token === null) {
                // Nothing left the server: a scheduled hour is let go, so the next sweep tries again.
                $key === null ? $settle(['status' => 'FAILED', 'error' => 'not_connected', 'body' => $body, 'leads' => $leads->count()]) : $claim()->delete();

                continue;
            }
            $res = $this->client->sendMessage($token, $target['jid'], $body);
            $settle([
                'status' => $res['ok'] ? 'SENT' : 'FAILED', 'error' => $res['ok'] ? null : (string) $res['error'],
                'body' => $body, 'leads' => $leads->count(),
            ]);
            if ($res['ok']) {
                $out['sent']++;
                $out['groups']++;
                $out['leads'] += $leads->count();
            } else {
                $out['error'] = (string) $res['error'];
            }
        }

        return $out;
    }

    /**
     * Which group hears about which leads. A section with its own group hears about itself; the
     * general group hears about everything nobody else was told.
     *
     * @return list<array{jid: string, label: ?string, departments: list<string>, unfiled: bool}>
     */
    private function targets(string $academyId): array
    {
        $general = self::settings($academyId)['group_jid'];
        $departments = LeadWork::departments($academyId);
        $targets = [];
        $leftover = [];
        foreach ($departments as $d) {
            if ($d['group_jid'] !== null && $d['group_jid'] !== $general) {
                $targets[$d['group_jid']] ??= ['jid' => $d['group_jid'], 'label' => $d['name'], 'departments' => [], 'unfiled' => false];
                $targets[$d['group_jid']]['departments'][] = $d['code'];
            } else {
                $leftover[] = $d['code'];
            }
        }
        if ($general !== null) {
            $targets[$general] = ['jid' => $general, 'label' => null, 'departments' => $leftover, 'unfiled' => true];
        }
        // The sales desk's own destinations ({@see Desks}): a group hears about every late lead,
        // a person on the team about the leads that are hers. A group one section has to itself
        // hears about that section's ({@see SalesSections}).
        $codes = array_column($departments, 'code');
        foreach (Desks::targets($academyId, Desks::SALES, Desks::FOLLOWUPS) as $t) {
            $hers = $t['person'] ? $codes : array_values(array_filter($codes, fn (string $code): bool => SalesSections::reaches($academyId, $t['jid'], $code)));
            $unfiled = $t['person'] || SalesSections::reaches($academyId, $t['jid'], null);
            $targets[$t['jid']] ??= [
                'jid' => $t['jid'], 'label' => null, 'departments' => $hers, 'unfiled' => $unfiled, 'everything' => $unfiled && count($hers) === count($codes),
                'assignee' => $t['person'] ? $t['user_id'] : null,
            ];
        }

        return array_values($targets);
    }

    /**
     * The open leads whose follow-up is late, oldest first, each with what it is waiting for.
     *
     * @param  list<string>  $departments
     * @return Collection<int, object>
     */
    private function late(string $academyId, array $departments, bool $unfiled, CarbonImmutable $now, string $tz, bool $everything = false, ?string $assignee = null): Collection
    {
        $query = DB::table('crm_leads as l')
            ->leftJoin('users as u', 'u.id', '=', 'l.assignee_id')
            ->where('l.academy_id', $academyId)
            ->whereNull('l.deleted_at')
            ->when($assignee !== null, fn ($q) => $q->where('l.assignee_id', $assignee))
            ->when(! $everything, fn ($w) => $w->where(function ($q) use ($departments, $unfiled): void {
                $q->whereIn('l.department', $departments);
                if ($unfiled) {
                    $q->orWhereNull('l.department');
                }
            }));
        LeadWork::due($query, 'overdue', Carbon::instance($now)->setTimezone($tz));

        return $query
            ->orderBy('l.follow_up_at')->orderBy('l.follow_up_time')
            ->limit(self::READ_LIMIT)
            ->get([
                'l.id', 'l.full_name', 'l.status', 'l.no_reply', 'l.payment_state', 'l.quote_minor', 'l.quote_currency',
                'l.follow_up_at', 'l.follow_up_time', 'l.next_action', 'u.full_name as agent',
                DB::raw("(select a.meta->>'result' from crm_lead_activities a where a.lead_id = l.id and a.meta->>'event' = 'CONTACT' order by a.created_at desc, a.id desc limit 1) as last_result"),
                DB::raw("(select tr.scheduled_at_utc + make_interval(mins => tr.duration_minutes) from trials tr where tr.lead_id = l.id and tr.deleted_at is null order by (tr.status = 'CANCELLED') asc, tr.scheduled_at_utc desc limit 1) as trial_ends_at"),
            ])
            ->each(function (object $lead) use ($now): void {
                // A trial still to come is an ordinary follow-up; one that is over is the forgotten kind.
                $trialOver = $lead->status === 'TRIAL' && ($lead->trial_ends_at === null || CarbonImmutable::parse((string) $lead->trial_ends_at)->lessThanOrEqualTo($now));
                $lead->waiting = match (true) {
                    $lead->payment_state === 'PENDING' => 'payment',
                    $trialOver => 'trial',
                    $lead->no_reply => 'no_reply',
                    $lead->last_result === 'LATER' => 'later',
                    in_array($lead->last_result, ['CONTACTED', 'INTERESTED'], true) && $lead->status !== 'TRIAL' => 'talked',
                    $lead->last_result === null && $lead->status === 'NEW' => 'new',
                    default => 'other',
                };
            });
    }

    /**
     * @param  Collection<int, object>  $leads
     */
    private function compose(string $academyId, ?string $label, Collection $leads, CarbonImmutable $now, string $tz): string
    {
        if (Desks::on($academyId)) {
            return $this->composeNeat($academyId, $label, $leads, $now, $tz);
        }
        $lines = ['*متابعات المبيعات'.($label !== null ? ' · '.$label : '').'*', $leads->count().' عميل مستني متابعة'];
        $by = $leads->groupBy('waiting');
        foreach (self::HEADINGS as $key => $heading) {
            $group = $by->get($key);
            if ($group === null) {
                continue;
            }
            $lines[] = '';
            $lines[] = '*'.$heading.' ('.$group->count().')*';
            foreach ($group->take(self::PER_SECTION) as $lead) {
                $lines[] = '• '.$this->line($lead, $now, $tz);
            }
            if ($group->count() > self::PER_SECTION) {
                $lines[] = '+ '.($group->count() - self::PER_SECTION).' كمان';
            }
        }
        $other = $by->get('other');
        if ($other !== null) {
            $lines[] = '';
            $lines[] = 'متابعات تانية متأخرة: '.$other->count();
        }
        $lines[] = '';
        $lines[] = rtrim(AcademyUrl::origin($academyId), '/').'/crm';

        return implode("\n", $lines);
    }

    /**
     * The same list where the academy has the desks, in the layout all their messages share.
     *
     * @param  Collection<int, object>  $leads
     */
    private function composeNeat(string $academyId, ?string $label, Collection $leads, CarbonImmutable $now, string $tz): string
    {
        $message = new TeamMessage('متابعات فات ميعادها ('.$leads->count().')', [$label ?? 'المبيعات'], $now->setTimezone($tz));
        $by = $leads->groupBy('waiting');
        foreach (self::HEADINGS as $key => $heading) {
            $group = $by->get($key);
            if ($group === null) {
                continue;
            }
            $message->section($heading.' ('.$group->count().')');
            foreach ($group->take(self::PER_SECTION) as $lead) {
                // How long first: a line that begins with a French name would read from the left.
                $message->item(implode(' · ', [$this->overdue($lead, $now, $tz), '*'.TeamMessage::plain((string) $lead->full_name).'*', ...$this->facts($lead)]));
            }
            $message->more($group->count() - self::PER_SECTION);
        }
        if (($other = $by->get('other')) !== null) {
            $message->section('متابعات تانية متأخرة: '.$other->count());
        }

        return $message->ask('كل عميل يتكلم ويتحدد له ميعاد جديد.')->link(rtrim(AcademyUrl::origin($academyId), '/').'/crm')->text();
    }

    private function line(object $lead, CarbonImmutable $now, string $tz): string
    {
        $facts = $this->facts($lead);
        $who = array_pop($facts);

        return implode(' · ', [trim((string) $lead->full_name), ...$facts, $this->overdue($lead, $now, $tz), $who]);
    }

    private function overdue(object $lead, CarbonImmutable $now, string $tz): string
    {
        $due = CarbonImmutable::parse($lead->follow_up_at.' '.($lead->follow_up_time ?? '23:59:59'), $tz);

        return 'من '.self::since((int) $due->diffInMinutes($now, true));
    }

    /** @return list<string> what they owe, when it is a payment, and last who has them */
    private function facts(object $lead): array
    {
        $facts = [];
        if ($lead->waiting === 'payment' && $lead->quote_minor && $lead->quote_currency) {
            $amount = $lead->quote_minor / 100;
            $facts[] = (fmod($amount, 1.0) === 0.0 ? number_format($amount) : number_format($amount, 2)).' '.$lead->quote_currency;
        }

        return [...$facts, $lead->agent !== null ? 'مع '.trim((string) $lead->agent) : 'بدون مسؤول'];
    }

    /** "3 ساعات", "يومين": how long, in the words the desk uses. */
    public static function since(int $minutes): string
    {
        [$n, $one, $two, $few, $many] = $minutes >= 1440
            ? [intdiv($minutes, 1440), 'يوم', 'يومين', 'أيام', 'يوم']
            : ($minutes >= 60
                ? [intdiv($minutes, 60), 'ساعة', 'ساعتين', 'ساعات', 'ساعة']
                : [max(1, $minutes), 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة']);

        return match (true) {
            $n === 1 => $one,
            $n === 2 => $two,
            $n <= 10 => $n.' '.$few,
            default => $n.' '.$many,
        };
    }

    private function timezone(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC');
    }
}
