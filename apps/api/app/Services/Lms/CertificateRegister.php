<?php

declare(strict_types=1);

namespace App\Services\Lms;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * The trainer's list of the certificates that were issued, and of who could be given one by hand
 * (docs/lms/v1 V1-11, step 9). What one certificate is, and what is done to it, is {@see Certificates}.
 */
final class CertificateRegister
{
    /** How many the page shows at a time, one PDF holds, and a file takes. */
    public const PAGE = 50;

    public const FILE = 10_000;

    /**
     * One page of the list, newest first. The counts are of what the search and the course leave, so
     * each tab says how many it would show.
     *
     * @param  array{search?: ?string, course_id?: ?string, status?: ?string, offset?: int, all?: bool}  $filters
     * @return array{certificates: list<array<string,mixed>>, total: int, limit: int, counts: array{all: int, valid: int, revoked: int}, courses: list<array{id: string, title: string, open: bool}>}
     */
    public static function list(string $academyId, array $filters = []): array
    {
        $found = Certificates::rows($academyId)->addSelect('l.email as learner_email')
            ->when(self::like($filters['search'] ?? null), function (Builder $q, string $like): void {
                $q->where(fn (Builder $any) => $any->where('cert.learner_name', 'ilike', $like)->orWhere('l.full_name', 'ilike', $like)
                    ->orWhere('l.email', 'ilike', $like)->orWhere('cert.serial', 'ilike', $like));
            })
            ->when($filters['course_id'] ?? null, fn (Builder $q, string $course) => $q->where('cert.course_id', $course));

        $counts = (clone $found)->reorder()->select([])
            ->selectRaw('count(*) as total, count(cert.revoked_at) as revoked')->first();
        $all = (int) $counts->total;
        $revoked = (int) $counts->revoked;
        $status = $filters['status'] ?? null;

        $rows = $found
            ->when($status === 'VALID', fn (Builder $q) => $q->whereNull('cert.revoked_at'))
            ->when($status === 'REVOKED', fn (Builder $q) => $q->whereNotNull('cert.revoked_at'))
            ->orderByDesc('cert.issued_at')->orderBy('cert.id');
        $rows = ($filters['all'] ?? false)
            ? $rows->limit(self::FILE)
            : $rows->offset((int) ($filters['offset'] ?? 0))->limit(self::PAGE);

        return [
            'certificates' => $rows->get()->map(fn (object $row): array => self::row($academyId, $row))->all(),
            'total' => match ($status) {
                'VALID' => $all - $revoked,
                'REVOKED' => $revoked,
                default => $all,
            },
            'limit' => self::PAGE,
            'counts' => ['all' => $all, 'valid' => $all - $revoked, 'revoked' => $revoked],
            'courses' => self::courses($academyId),
        ];
    }

    /**
     * One certificate as the list shows it.
     *
     * @param  object  $row  a row of {@see Certificates::rows()} with the learner's email
     * @return array<string,mixed>
     */
    public static function row(string $academyId, object $row): array
    {
        return [
            'id' => (string) $row->id,
            'learner_id' => (string) $row->learner_id,
            'learner_email' => (string) $row->learner_email,
            'course_id' => (string) $row->course_id,
            'status' => $row->revoked_at === null ? 'VALID' : 'REVOKED',
            'revoked_on' => $row->revoked_on,
            'revoked_reason' => $row->revoked_reason,
            'verify_url' => Certificates::verifyUrl($academyId, (string) $row->serial),
        ] + Certificates::facts($row);
    }

    /** @return array<string,mixed>|null */
    public static function one(string $academyId, string $id): ?array
    {
        $row = Certificates::rows($academyId)->addSelect('l.email as learner_email')->where('cert.id', $id)->first();

        return $row === null ? null : self::row($academyId, $row);
    }

    /**
     * Several, ready to draw, in the order asked. A revoked one is not printed.
     *
     * @param  list<string>  $ids
     * @return list<array<string,mixed>>
     */
    public static function print(string $academyId, array $ids): array
    {
        $rows = Certificates::rows($academyId)->whereIn('cert.id', $ids)->whereNull('cert.revoked_at')->get()->keyBy('id');

        return collect($ids)->unique()->filter(fn (string $id): bool => $rows->has($id))
            ->map(fn (string $id): array => ['id' => $id] + Certificates::drawn($academyId, $rows->get($id)))
            ->values()->all();
    }

    /**
     * Who studies a course now and was never given its certificate, with how far they got.
     *
     * @return list<array{id: string, full_name: string, email: string, lessons_done: int, lessons_total: int}>
     */
    public static function candidates(string $academyId, string $courseId, ?string $search = null): array
    {
        return DB::table('enrollments as e')->join('learners as l', 'l.id', '=', 'e.learner_id')
            ->where('e.academy_id', $academyId)->where('e.course_id', $courseId)->where('e.status', 'ACTIVE')
            ->whereNotExists(fn (Builder $q) => $q->from('course_certificates as cert')
                ->whereColumn('cert.learner_id', 'e.learner_id')->whereColumn('cert.course_id', 'e.course_id'))
            ->when(self::like($search), fn (Builder $q, string $like) => $q->where(
                fn (Builder $any) => $any->where('l.full_name', 'ilike', $like)->orWhere('l.email', 'ilike', $like)))
            ->select(['l.id', 'l.full_name', 'l.email'])
            ->selectRaw('(select count(*) from lessons le where le.course_id = e.course_id and '.CourseCompletion::countsSql('le').') as lessons_total')
            ->selectRaw("(select count(*) from lesson_progress p join lessons le on le.id = p.lesson_id
                where p.learner_id = e.learner_id and le.course_id = e.course_id and p.status = 'COMPLETED' and ".CourseCompletion::countsSql('le').') as lessons_done')
            ->orderBy('l.full_name')->orderBy('l.id')->limit(self::PAGE)->get()
            ->map(fn (object $row): array => [
                'id' => (string) $row->id,
                'full_name' => (string) $row->full_name,
                'email' => (string) $row->email,
                'lessons_done' => (int) $row->lessons_done,
                'lessons_total' => (int) $row->lessons_total,
            ])->all();
    }

    /**
     * The courses to narrow the list by: the trainer's own, and a deleted one (`open` false) whose
     * certificates are still out there.
     *
     * @return list<array{id: string, title: string, open: bool}>
     */
    private static function courses(string $academyId): array
    {
        return DB::table('courses as c')->where('c.academy_id', $academyId)
            ->where(fn (Builder $q) => $q->whereNull('c.deleted_at')
                ->orWhereExists(fn (Builder $cert) => $cert->from('course_certificates as cert')->whereColumn('cert.course_id', 'c.id')))
            ->orderBy('c.title')->orderBy('c.id')->get(['c.id', 'c.title', 'c.deleted_at'])
            ->map(fn (object $c): array => ['id' => (string) $c->id, 'title' => (string) $c->title, 'open' => $c->deleted_at === null])
            ->all();
    }

    /** What was typed, found anywhere in a text. Null for nothing typed. */
    private static function like(?string $search): ?string
    {
        $search = trim((string) $search);

        return $search === '' ? null : '%'.addcslashes($search, '%_\\').'%';
    }
}
