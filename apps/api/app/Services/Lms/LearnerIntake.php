<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Support\Lms\BuyerPhone;
use App\Support\Lms\Refusal;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * Students a trainer brings in themselves (docs/lms/v1 V1-10): one typed in, or a list from a file.
 *
 *  - Nobody types a password for somebody else. A new student gets a one-time link and chooses one;
 *    until then the account has a password no one knows. The link is never shown to the trainer.
 *  - An email that has an account is never made twice: its owner is given the courses instead.
 *  - A list larger than the seats left is refused whole. Half a list is worse than none.
 *
 * No order is written, so nothing here counts as a sale. Runs in the academy's tenant context.
 */
final class LearnerIntake
{
    /** How long the first link works. The student may not look at their inbox today. */
    public const INVITE_DAYS = 7;

    /** Between two messages of one list: a mail server and a WhatsApp number both dislike a burst. */
    private const MAIL_GAP_SECONDS = 1;

    private const WHATSAPP_GAP_SECONDS = 10;

    /** How many links stay open when another is sent; the rest leave room for "forgot password". */
    private const KEPT_LINKS = 2;

    public function __construct(private readonly LmsMail $mail, private readonly LmsWhatsApp $whatsapp) {}

    /**
     * What each row would do, without doing it.
     *
     * `state` is `new`, `existing` (the email has an account here), `duplicate` (the same email is in
     * an earlier row, whose line is `same_as`) or `error` with a `reason`: name_missing,
     * email_missing, email_invalid, phone_invalid, too_long, blocked.
     *
     * @param  list<array{line?: int, full_name?: ?string, email?: ?string, phone?: ?string}>  $rows
     * @return list<array{line: int, full_name: string, email: string, phone: ?string, state: string, reason: ?string, same_as: ?int, learner_id: ?string}>
     */
    public function check(string $academyId, array $rows): array
    {
        $currency = (string) DB::table('academies')->where('id', $academyId)->value('default_currency');
        $emails = array_map(static fn (array $row): string => mb_strtolower(trim((string) ($row['email'] ?? ''))), $rows);
        $known = $this->known($academyId, $emails);

        $seen = [];
        $checked = [];
        foreach ($rows as $i => $row) {
            $email = $emails[$i];
            $line = (int) ($row['line'] ?? $i + 1);
            $name = trim((string) ($row['full_name'] ?? ''));
            $typed = trim((string) ($row['phone'] ?? ''));
            $phone = $typed === '' ? null : (BuyerPhone::e164($typed, $currency) ?? $typed);
            $account = $known->get($email);

            // An account keeps its own name, so a row that only names the email is enough for one.
            $reason = match (true) {
                $email === '' => 'email_missing',
                mb_strlen($email) > 255 || mb_strlen($name) > 255 => 'too_long',
                filter_var($email, FILTER_VALIDATE_EMAIL) === false => 'email_invalid',
                $account !== null && $account->status !== 'ACTIVE' => 'blocked',
                $account === null && $name === '' => 'name_missing',
                $account === null && $phone !== null && ! self::looksLikePhone($phone) => 'phone_invalid',
                default => null,
            };
            $state = match (true) {
                $reason !== null => 'error',
                isset($seen[$email]) => 'duplicate',
                $account !== null => 'existing',
                default => 'new',
            };

            $checked[] = [
                'line' => $line,
                'full_name' => $name,
                'email' => $email,
                'phone' => $phone,
                'state' => $state,
                'reason' => $reason,
                'same_as' => $state === 'duplicate' ? $seen[$email] : null,
                'learner_id' => $account === null ? null : (string) $account->id,
            ];
            if ($reason === null) {
                $seen[$email] ??= $line;
            }
        }

        return $checked;
    }

    /**
     * Add the good rows, open the courses for all of them and send each their message.
     *
     * The rows are checked again here, under the site's registration lock: an account may have been
     * made since the preview. Refusals come before the first write.
     *
     * @param  list<array{line?: int, full_name?: ?string, email?: ?string, phone?: ?string}>  $rows
     * @param  list<string>  $courseIds  courses of this academy, already looked up
     * @return array{created: int, opened: int, unchanged: int, skipped: int, rows: list<array<string, mixed>>}
     *                                                                                                          `opened`: had an account and was given at least one course; `unchanged`: had an account and every course already
     */
    public function add(string $academyId, array $rows, array $courseIds): array
    {
        self::refuseClosed($academyId);
        Capacity::holdRegistrations($academyId);

        $rows = $this->check($academyId, $rows);
        $new = array_values(array_filter($rows, static fn (array $row): bool => $row['state'] === 'new'));
        $existing = array_values(array_filter($rows, static fn (array $row): bool => $row['state'] === 'existing'));

        $seats = Capacity::learnerSeats($academyId);
        if ($seats['left'] !== null && count($new) > $seats['left']) {
            Refusal::because('learner_limit_reached', 'There are not enough places left on the plan.', 402,
                ['needed' => count($new), 'left' => $seats['left']]);
        }

        // One hash for the whole list: hashing is slow by design, and nobody knows what it was made from.
        $password = $new === [] ? '' : Hash::make(Str::random(64));
        foreach ($new as $i => $row) {
            $new[$i]['learner_id'] = (string) Str::uuid();
        }
        foreach (array_chunk($new, 200) as $chunk) {
            DB::table('learners')->insert(array_map(static fn (array $row): array => [
                'id' => $row['learner_id'], 'academy_id' => $academyId, 'email' => $row['email'], 'password' => $password,
                'full_name' => $row['full_name'], 'phone' => $row['phone'], 'status' => 'ACTIVE',
            ], $chunk));
        }

        $opened = $this->open($academyId, array_column([...$new, ...$existing], 'learner_id'), $courseIds);

        // A course that is not on the site yet is theirs from now and is not announced.
        $titles = DB::table('courses')->where('academy_id', $academyId)->whereIn('id', $courseIds)
            ->where('status', 'PUBLISHED')->pluck('title', 'id')->all();
        $sent = 0;
        foreach ($new as $row) {
            $this->invite($academyId, $row, array_values($titles), $sent++);
        }
        $given = 0;
        foreach ($existing as $row) {
            $courses = $opened[$row['learner_id']] ?? [];
            $given += $courses === [] ? 0 : 1;
            $announced = array_values(array_intersect_key($titles, array_flip($courses)));
            if ($announced !== []) {
                $this->announce($academyId, $row['learner_id'], $announced, $sent++);
            }
        }

        return [
            'created' => count($new),
            'opened' => $given,
            'unchanged' => count($existing) - $given,
            'skipped' => count($rows) - count($new) - count($existing),
            'rows' => [...$new, ...$existing],
        ];
    }

    /** Send a student the link again. The earlier ones go, but for the last, which may be the one they open. */
    public function reinvite(string $academyId, object $learner): void
    {
        self::refuseClosed($academyId);
        if ((string) $learner->status !== 'ACTIVE') {
            Refusal::because('learner_blocked', 'This student is blocked.');
        }
        if (PasswordLinks::sentWithin((string) $learner->id, seconds: 60)) {
            Refusal::because('invite_just_sent', 'A link was sent a moment ago.', 429);
        }

        PasswordLinks::retire((string) $learner->id, keep: self::KEPT_LINKS - 1);
        $titles = DB::table('enrollments as e')->join('courses as c', 'c.id', '=', 'e.course_id')
            ->where('e.academy_id', $academyId)->where('e.learner_id', $learner->id)->where('e.status', 'ACTIVE')
            ->where('c.status', 'PUBLISHED')->whereNull('c.deleted_at')->orderBy('e.enrolled_at')->pluck('c.title')->all();
        $this->invite($academyId, [
            'learner_id' => (string) $learner->id, 'full_name' => (string) $learner->full_name,
            'email' => (string) $learner->email, 'phone' => $learner->phone,
        ], $titles, 0);
    }

    // ── inside ───────────────────────────────────────────────────────────────

    /** Nothing new starts on a site whose plan has ended, whoever starts it. */
    private static function refuseClosed(string $academyId): void
    {
        if (SiteStanding::of($academyId) !== SiteStanding::OPEN) {
            Refusal::because(SiteStanding::REFUSAL_CODE, 'The plan has ended. Renew it to add students.');
        }
    }

    /**
     * @param  list<string>  $emails
     * @return Collection<string, object> by email
     */
    private function known(string $academyId, array $emails): Collection
    {
        $known = collect();
        foreach (array_chunk(array_values(array_unique(array_filter($emails))), 500) as $chunk) {
            $marks = implode(',', array_fill(0, count($chunk), '?'));
            $known = $known->concat(DB::table('learners')->where('academy_id', $academyId)
                ->whereRaw("lower(email) in ({$marks})", $chunk)->get(['id', 'email', 'status']));
        }

        return $known->keyBy(static fn (object $l): string => mb_strtolower((string) $l->email));
    }

    private static function looksLikePhone(string $phone): bool
    {
        $digits = preg_match_all('/\d/u', $phone);

        return $digits >= 7 && $digits <= 15 && mb_strlen($phone) <= 32 && preg_match('/\p{L}/u', $phone) !== 1;
    }

    /**
     * Open the courses. One taken away earlier is given back and keeps the day it was first opened.
     *
     * @param  list<string>  $learnerIds
     * @param  list<string>  $courseIds
     * @return array<string, list<string>> what was closed to each learner until now
     */
    private function open(string $academyId, array $learnerIds, array $courseIds): array
    {
        $opened = [];
        foreach (array_chunk($learnerIds, 200) as $chunk) {
            foreach ($courseIds as $courseId) {
                $holding = DB::table('enrollments')->where('academy_id', $academyId)->where('course_id', $courseId)
                    ->whereIn('learner_id', $chunk)->where('status', 'ACTIVE')->pluck('learner_id')->map('strval')->all();
                $without = array_values(array_diff($chunk, $holding));
                if ($without === []) {
                    continue;
                }
                DB::table('enrollments')->upsert(array_map(static fn (string $learnerId): array => [
                    'id' => (string) Str::uuid(), 'academy_id' => $academyId, 'learner_id' => $learnerId,
                    'course_id' => $courseId, 'status' => 'ACTIVE', 'enrolled_at' => now(),
                ], $without), ['learner_id', 'course_id'], ['status']);
                foreach ($without as $learnerId) {
                    $opened[$learnerId][] = $courseId;
                }
            }
        }

        return $opened;
    }

    /**
     * @param  array{learner_id: string, full_name: string, email: string, phone: ?string, ...}  $row
     * @param  list<string>  $titles
     */
    private function invite(string $academyId, array $row, array $titles, int $place): void
    {
        $path = PasswordLinks::mint($academyId, $row['learner_id'], self::INVITE_DAYS * 24 * 60, 'EMAIL').'&new=1';
        $this->send($academyId, $row['learner_id'], $row['email'], $row['phone'], 'account_ready',
            ['name' => $row['full_name'], 'email' => $row['email'], 'days' => (string) self::INVITE_DAYS], $titles, $path, $place);
    }

    /** @param  list<string>  $titles */
    private function announce(string $academyId, string $learnerId, array $titles, int $place): void
    {
        $learner = DB::table('learners')->where('academy_id', $academyId)->where('id', $learnerId)->first(['full_name', 'email', 'phone']);
        $this->send($academyId, $learnerId, (string) $learner->email, $learner->phone, 'course_opened',
            ['name' => (string) $learner->full_name], $titles, '/me', $place);
    }

    /**
     * @param  array<string, string>  $vars
     * @param  list<string>  $titles
     * @param  int  $place  how many messages of this list go before it
     */
    private function send(string $academyId, string $learnerId, string $email, ?string $phone, string $template, array $vars, array $titles, string $path, int $place): void
    {
        $opts = ['facts' => [['courses', implode(' · ', $titles)]], 'path' => $path];
        $this->mail->learner($academyId, $email, $template, $vars, $opts + ['delay' => $place * self::MAIL_GAP_SECONDS]);
        $this->whatsapp->learner($academyId, $learnerId, $phone, $template, $vars, $opts + ['delay' => $place * self::WHATSAPP_GAP_SECONDS]);
    }
}
