<?php

declare(strict_types=1);

namespace App\Services\Lms;

use App\Services\Lms\Quizzes\QuizPaper;
use Illuminate\Support\Facades\DB;

/**
 * The ONE answer to "can a visitor get this course right now?" (docs/lms/14 R3).
 *
 * A course can be acquired when it has something to teach and a door that opens:
 *  - free → anyone signed in joins it;
 *  - paid → checkout is on AND the academy has a live receiving account, OR access codes are on.
 *
 * "Something to teach" is a lesson a learner can open NOW, not just a lesson row: an uploaded video
 * may be saved on a lesson while it is still being transcoded, and a transcode can fail. A course
 * whose lessons all wait on such a file has nothing to deliver yet ({@see readyLessonSql()}).
 *
 * Publishing, the owner's editor, the public catalogue, checkout, the free join and code redemption
 * all read this class, so a course is never advertised by one of them and refused by another.
 *
 * The whole site can be off sale too: when the trainer's plan lapses every course reads SITE_LAPSED on
 * the learner site, so each of those callers says "not available" without knowing why
 * ({@see SiteStanding}).
 *
 * The rule refuses only at the moment of publishing. Once a course is live nothing here unpublishes
 * it: when its last door closes (the last receiving account is switched off, codes are turned off,
 * a price is added, the last lesson is deleted, its only video fails) it stays published and its
 * learners stay in — it is reported as not available, the site stops offering it, and the owner is
 * told what to fix. It is on offer again, with nobody touching it, the moment the reason is gone.
 */
final class CourseSale
{
    /** Nothing to learn yet. */
    public const NO_LESSONS = 'NO_LESSONS';

    /** It has lessons, but none can be opened right now: each waits on an upload that is not READY. */
    public const NO_READY_LESSON = 'NO_READY_LESSON';

    /** Priced, and neither checkout (with a live account) nor a code can unlock it. */
    public const NO_PAYMENT_ROUTE = 'NO_PAYMENT_ROUTE';

    /**
     * The trainer's plan lapsed ({@see SiteStanding}): the site serves what learners already own and
     * offers nothing new, whatever the course itself is set to. Only ever on a lapsed site's request.
     */
    public const SITE_LAPSED = 'SITE_LAPSED';

    /**
     * The academy's live receiving accounts, by type and in the order the checkout lists them.
     * Types only: the account a method pays into is shown at checkout, behind sign-in, never here.
     *
     * @return list<string>
     */
    public static function activeMethodTypes(string $academyId): array
    {
        return DB::table('lms_payment_methods')
            ->where('academy_id', $academyId)
            ->where('is_active', true)
            ->orderBy('position')
            ->orderBy('type')
            ->pluck('type')
            ->map(fn ($type): string => (string) $type)
            ->all();
    }

    public static function acceptsPayments(string $academyId): bool
    {
        return DB::table('lms_payment_methods')
            ->where('academy_id', $academyId)
            ->where('is_active', true)
            ->exists();
    }

    /** Does the course have any lesson at all — whether or not it can be opened yet? */
    public static function hasLessons(string $courseId): bool
    {
        return DB::table('lessons')->where('course_id', $courseId)->exists();
    }

    /**
     * Can lesson `$l` be opened right now? A SQL condition over one `lessons` row.
     *
     * It follows what each type is saved with (LessonController::buildTypePayload) and what the
     * player needs to show it (BuildsCourseOutline). A lesson that plays an UPLOADED file, and a
     * quiz, can be saved before they can be opened:
     *  - VIDEO_UPLOAD plays an uploaded file — ready only once that file is READY (not while it is
     *    still processing, not after it failed, not if the file is gone);
     *  - AUDIO is either an uploaded file (same rule) or a link (ready as saved);
     *  - QUIZ is ready once it has a question ({@see QuizPaper::readySql()});
     *  - YOUTUBE, TEXT, PDF carry their content on the row — ready as saved.
     *
     * The one definition: every check and filter is built from it, so the catalogue, the editor,
     * checkout and a code can never disagree about the same lesson.
     *
     * @param  string  $l  the alias (or name) the `lessons` table has in the surrounding query
     */
    public static function readyLessonSql(string $l = 'l'): string
    {
        $uploadReady = 'exists (select 1 from media_assets ready_ma'
            ." where ready_ma.id = {$l}.media_asset_id and ready_ma.status = 'READY')";

        return "(case {$l}.type"
            ." when 'VIDEO_UPLOAD' then {$uploadReady}"
            ." when 'AUDIO' then case when {$l}.media_asset_id is not null then {$uploadReady}"
            ." else {$l}.attachment_path is not null end"
            ." when 'QUIZ' then ".QuizPaper::readySql("{$l}.quiz_id")
            .' else true end)';
    }

    /**
     * "This course has a lesson that can be opened now", as a SQL condition for a query that lists
     * courses — part of that one statement, never a query per course.
     *
     * @param  string  $courseId  the column holding the course id in the surrounding query
     */
    public static function hasReadyLessonSql(string $courseId = 'c.id'): string
    {
        return "exists (select 1 from lessons ready_l where ready_l.course_id = {$courseId} and "
            .self::readyLessonSql('ready_l').')';
    }

    /** Does the course have at least one lesson a learner can open right now? */
    public static function hasReadyLesson(string $courseId): bool
    {
        return DB::table('lessons as l')
            ->where('l.course_id', $courseId)
            ->whereRaw(self::readyLessonSql('l'))
            ->exists();
    }

    /**
     * How the course can be acquired, given the facts it cannot know from its own row.
     *
     * `sells_online` keeps its meaning — the Buy button has somewhere to send the money — and
     * `available` is the whole answer; `sale_blocker` says why it is "no", for the owner.
     *
     * `$hasReadyLesson` may be left out by a caller that looks at ONE course: it is then read here,
     * so no caller can sell on "has a lesson" alone by forgetting it. A list passes it for every row
     * (selected with {@see hasReadyLessonSql()}) and costs no extra query.
     *
     * @param  object  $course  a courses row carrying price_minor, checkout_enabled, code_enabled —
     *                          and id, unless $hasReadyLesson is given
     * @return array{is_free: bool, checkout_enabled: bool, code_enabled: bool, sells_online: bool, available: bool, sale_blocker: ?string}
     */
    public static function state(object $course, bool $acceptsPayments, bool $hasLessons, ?bool $hasReadyLesson = null): array
    {
        $free = (int) ($course->price_minor ?? 0) === 0;
        $checkout = (bool) $course->checkout_enabled;
        $codes = (bool) $course->code_enabled;
        $lapsed = SiteStanding::isLapsed();
        $sellsOnline = ! $lapsed && ! $free && $checkout && $acceptsPayments;

        if ($hasLessons && $hasReadyLesson === null) {
            if (! isset($course->id)) {
                throw new \LogicException('CourseSale::state() needs the course id, or $hasReadyLesson.');
            }
            $hasReadyLesson = self::hasReadyLesson((string) $course->id);
        }

        $blocker = match (true) {
            $lapsed => self::SITE_LAPSED,
            ! $hasLessons => self::NO_LESSONS,
            ! $hasReadyLesson => self::NO_READY_LESSON,
            ! $free && ! $sellsOnline && ! $codes => self::NO_PAYMENT_ROUTE,
            default => null,
        };

        return [
            'is_free' => $free,
            'checkout_enabled' => $checkout,
            'code_enabled' => $codes,
            'sells_online' => $sellsOnline,
            'available' => $blocker === null,
            'sale_blocker' => $blocker,
        ];
    }

    /**
     * Published courses that are priced and sold at checkout only, for an academy with no live
     * receiving account — what the payments screen warns about when the last one is switched off.
     *
     * @return list<array{id: string, title: string}>
     */
    public static function waitingForPaymentMethod(string $academyId): array
    {
        if (self::acceptsPayments($academyId)) {
            return [];
        }

        return DB::table('courses')
            ->where('academy_id', $academyId)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->where('price_minor', '>', 0)
            ->where('checkout_enabled', true)
            ->where('code_enabled', false)
            ->orderBy('title')
            ->limit(50)
            ->get(['id', 'title'])
            ->map(fn (object $c): array => ['id' => (string) $c->id, 'title' => (string) $c->title])
            ->all();
    }

    /** Refuse publishing a priced course nobody could buy. The web translates the code. */
    public static function refusePublish(): never
    {
        abort(response()->json([
            'code' => 'course_not_purchasable',
            'message' => 'Add a payment method or turn on access codes before publishing a paid course.',
        ], 422));
    }

    /**
     * Refuse publishing a course with nothing a learner could open yet — its lessons all wait on an
     * upload that is still processing, or that failed. The web translates the code.
     */
    public static function refusePublishUnready(): never
    {
        abort(response()->json([
            'code' => 'course_content_not_ready',
            'message' => 'No lesson in this course can be opened yet. Wait for the video to finish processing, or add a lesson that is ready, then publish.',
        ], 422));
    }

    /**
     * Refuse a purchase or a free join for a course that is not on offer right now. On a lapsed site
     * the refusal says so instead, whichever caller reached it.
     */
    public static function refuseSale(string $message = 'This course is not on sale right now.'): never
    {
        SiteStanding::refuseNew();
        abort(response()->json(['code' => 'course_not_on_sale', 'message' => $message], 422));
    }
}
