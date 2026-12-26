<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Services\SessionGenerator;
use App\Support\AuthContext;
use App\Support\Entitlement;
use App\Support\Lms\StorageOversight;
use App\Support\Tenancy;
use App\Support\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * Records that look wrong in the clients' academies, counted per client for the Super Admin's
 * assistant. Counts only: never a student's, a parent's or a teacher's name. Each rule is something
 * that has gone wrong for a real client, and says when it can be right after all, so what it finds
 * is a thing to look at and not a verdict.
 *
 * Read inside each client's own tenant context, like {@see StorageOversight}.
 */
final class DataChecks
{
    private const LIVE = "s.hidden_at is null and s.status in ('SCHEDULED','ATTENDED','ABSENT_UNEXCUSED','FREE')";

    /** name => [what it counts and when that is fine, the count] */
    private static function rules(): array
    {
        $live = self::LIVE;

        return [
            'same_lesson_twice' => ['A student with two lessons or more at the very same moment in the last 60 days: counted twice in the bill and the salary. Fine if the office records a double lesson that way on purpose.',
                "select count(*) from (select 1 from sessions s join students st on st.id = s.student_id and st.deleted_at is null
                 where {$live} and s.scheduled_at_utc > now() - interval '60 days' group by s.student_id, s.scheduled_at_utc having count(*) > 1) x"],
            'teachers_without_a_rate' => ['Teachers who taught in the last 45 days and have no lesson price, so their salary comes out at zero. Fine for a volunteer.',
                "select count(*) from teachers t where t.deleted_at is null and t.is_active and t.pay_type <> 'FIXED'
                 and coalesce(t.session_rate_minor, 0) = 0 and coalesce(t.lesson40_minor, 0) = 0
                 and not exists (select 1 from teacher_student_rates r where r.teacher_id = t.id and r.rate_minor > 0)
                 and exists (select 1 from sessions s where s.teacher_id = t.id and s.status = 'ATTENDED' and s.hidden_at is null and s.scheduled_at_utc > now() - interval '45 days')", ],
            'taught_lessons_paid_zero' => ['Taught lessons that sit at zero in this or last month\'s salary although the teacher has a price now: the price was set after the lessons, and the salary needs to be recalculated.',
                "select count(*) from payout_line_items l join payouts p on p.id = l.payout_id join teachers t on t.id = p.teacher_id join sessions s on s.id = l.session_id
                 where l.amount_minor = 0 and s.status = 'ATTENDED' and s.teacher_pay_share_bp is null and t.pay_type <> 'FIXED' and t.session_rate_minor > 0
                 and p.transferred_at is null and make_date(p.period_year, p.period_month, 1) >= date_trunc('month', now() - interval '1 month')", ],
            'students_without_lessons' => ['Current students with no lesson in 30 days, no timetable and no group. They still count as students. Often someone who left and was never moved to former students, or who only bought a course.',
                "select count(*) from students st where st.status = 'REGULAR' and st.deleted_at is null and st.resume_on is null and st.stop_snapshot is null
                 and not exists (select 1 from sessions s where s.student_id = st.id and s.hidden_at is null and s.scheduled_at_utc > now() - interval '30 days')
                 and not exists (select 1 from class_group_members m where m.student_id = st.id and m.left_on is null)
                 and not exists (select 1 from schedules h where h.student_id = st.id and h.is_active and h.deleted_at is null)", ],
            'timetables_making_no_lessons' => ['Running weekly timetables with no lesson in the coming 8 days. Fine during a holiday or a term break.',
                "select count(*) from schedules h join students st on st.id = h.student_id and st.deleted_at is null and st.status = 'REGULAR'
                 where h.is_active and h.deleted_at is null and (h.start_date is null or h.start_date <= current_date)
                 and exists (select 1 from schedule_slots ss where ss.schedule_id = h.id)
                 and not exists (select 1 from sessions s where s.schedule_id = h.id and s.hidden_at is null and s.scheduled_at_utc > now() and s.scheduled_at_utc < now() + interval '8 days')", ],
            'coming_lessons_of_someone_removed' => ['Coming lessons of a student or a teacher who was removed.',
                "select count(*) from sessions s join students st on st.id = s.student_id left join teachers t on t.id = s.teacher_id
                 where s.status = 'SCHEDULED' and s.hidden_at is null and s.scheduled_at_utc > now() and (st.deleted_at is not null or t.deleted_at is not null)", ],
            'unpaid_bills_of_someone_removed' => ['Unpaid bills of a student or a parent who was removed: they keep the unpaid total high. Fine while the academy still expects that money.',
                "select count(*) from invoices i left join students st on st.id = i.student_id left join guardians g on g.id = i.guardian_id
                 where i.status in ('OPEN','CLOSED','PARTIALLY_PAID') and i.total_minor > i.amount_paid_minor and (st.deleted_at is not null or g.deleted_at is not null)", ],
            'paid_bills_with_money_missing' => ['Bills marked paid whose recorded payment is less than the bill.',
                "select count(*) from invoices i where i.status = 'PAID' and i.amount_paid_minor < i.total_minor"],
            'same_student_entered_twice' => ['The same name twice in one family among current students.',
                "select count(*) from (select 1 from students where deleted_at is null and status = 'REGULAR'
                 group by guardian_id, regexp_replace(translate(lower(btrim(full_name)), 'أإآىة', 'ااايه'), '\\s+', ' ', 'g') having count(*) > 1) x", ],
            'two_open_packages' => ['A student with two open packages for the same teacher and subject: lessons may be taken from the wrong one.',
                "select count(*) from (select 1 from lesson_packages where status = 'ACTIVE' group by student_id, teacher_id, course having count(*) > 1) x"],
        ];
    }

    /**
     * @param  list<array{id: string, name: string}>  $clients
     * @return array{checked: int, rules: array<string, string>, found: list<array<string, mixed>>, clean: list<string>}
     */
    public static function over(array $clients, AuthContext $actor): array
    {
        $rules = self::rules();
        $select = 'select '.implode(', ', array_map(fn (string $name, array $rule): string => "({$rule[1]}) as {$name}", array_keys($rules), $rules));

        $found = [];
        $clean = [];
        $broken = [];
        try {
            foreach ($clients as $client) {
                $inside = new AuthContext($actor->userId, $client['id'], 'SUPER_ADMIN', $actor->permissions);
                $counts = array_map('intval', Tenancy::withContext($inside, fn (): array => (array) DB::selectOne($select)));
                // Lessons typed by hand: a timetable that makes none is how that academy works.
                if ($counts['timetables_making_no_lessons'] > 0 && in_array(SessionGenerator::MANUAL_CAPABILITY, Entitlement::resolve($client['id'])['capabilities'] ?? [], true)) {
                    $counts['timetables_making_no_lessons'] = 0;
                }
                $counts = array_filter($counts);
                $broken += $counts;
                if ($counts === []) {
                    $clean[] = $client['name'];
                } else {
                    $found[] = ['client' => $client['name'], 'counts' => $counts];
                }
            }
        } finally {
            // The setting outlives the savepoint that made it: hand the request its own context back.
            TenantContext::apply($actor->userId, $actor->academyId, $actor->role, local: true);
        }
        usort($found, fn (array $a, array $b): int => array_sum($b['counts']) <=> array_sum($a['counts']));

        return [
            'checked' => count($clients),
            'rules' => array_map(fn (array $rule): string => $rule[0], array_intersect_key($rules, $broken)),
            'nothing_found_for' => array_keys(array_diff_key($rules, $broken)),
            'found' => $found,
            'clean' => $clean,
        ];
    }
}
