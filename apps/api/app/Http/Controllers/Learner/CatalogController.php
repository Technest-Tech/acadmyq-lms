<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Learner\Concerns\BuildsCourseOutline;
use App\Http\Controllers\Learner\Concerns\InteractsWithLearner;
use App\Services\Lms\CourseSale;
use App\Support\Lms\CertificateSettings;
use App\Support\Lms\Refusal;
use App\Support\Lms\ShareCover;
use App\Support\LmsMedia;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

/**
 * The PUBLIC course catalog on the LMS learner site (docs/lms/06). No auth — anyone on the academy's
 * subdomain can browse PUBLISHED courses and open a course's outline. Lesson CONTENT is withheld
 * unless the lesson is a free preview; the enrollment-gated player (PlayerController) serves the rest
 * to redeemed learners. RLS scopes everything to the subdomain's academy.
 */
final class CatalogController extends Controller
{
    use BuildsCourseOutline, InteractsWithLearner;

    /** GET /api/learn/courses — the published catalog. */
    public function index(): JsonResponse
    {
        $academyId = $this->currentAcademyId();
        $currency = $this->academyCurrency($academyId);
        $acceptsPayments = CourseSale::acceptsPayments($academyId);

        $courses = DB::table('courses as c')
            ->where('c.status', 'PUBLISHED')
            ->whereNull('c.deleted_at')
            ->orderByDesc('c.published_at')
            ->get([
                'c.id', 'c.title', 'c.slug', 'c.subtitle', 'c.cover_image_path', 'c.price_minor', 'c.compare_at_minor', 'c.published_at',
                'c.updated_at', 'c.checkout_enabled', 'c.code_enabled', 'c.level', 'c.category',
                // The card's facts (docs/lms/09). Correlated counts, not joins: a catalogue is tens of
                // rows, and this keeps one row per course without a group-by over every lesson.
                DB::raw('(select count(*) from lessons l where l.course_id = c.id) as lesson_count'),
                DB::raw('(select count(*) from course_sections s where s.course_id = c.id) as section_count'),
                DB::raw('(select coalesce(sum(l.duration_seconds), 0) from lessons l where l.course_id = c.id) as duration_seconds'),
                DB::raw('(select count(*) from lessons l where l.course_id = c.id and l.is_preview) as preview_count'),
                DB::raw("(select count(*) from enrollments e where e.course_id = c.id and e.status = 'ACTIVE') as learner_count"),
                // `lesson_count` is what the card shows; whether any of those lessons can be opened
                // right now is what decides the sale (CourseSale) — same statement, no extra query.
                DB::raw(CourseSale::hasReadyLessonSql('c.id').' as has_ready_lesson'),
            ])
            ->map(fn (object $c): array => [
                'id' => (string) $c->id,
                'title' => (string) $c->title,
                'slug' => (string) $c->slug,
                'subtitle' => $c->subtitle,
                'cover_image_path' => LmsMedia::coverUrl($c->cover_image_path),
                'lesson_count' => (int) $c->lesson_count,
                'section_count' => (int) $c->section_count,
                'duration_seconds' => (int) $c->duration_seconds,
                'preview_count' => (int) $c->preview_count,
                'learner_count' => (int) $c->learner_count,
                'published_at' => $this->iso($c->published_at),
                'updated_at' => $this->iso($c->updated_at),
                'price_minor' => (int) $c->price_minor,
                'compare_at_minor' => $this->priceBefore($c),
                'currency' => $currency,
                'is_free' => (int) $c->price_minor === 0,
                // Two chips, and only when the client set them (docs/lms/09 §3). The catalogue's
                // level and topic facets are built from exactly these values, so a client who
                // never filled them in gets no facets rather than a filter over "null".
                'level' => $c->level,
                'category' => $c->category,
            ] + $this->channels($c, $acceptsPayments, (int) $c->lesson_count > 0, (bool) $c->has_ready_lesson));

        return response()->json(['courses' => $courses]);
    }

    /**
     * How this course may be unlocked, as the sales page has to render it (docs/lms/10 §1).
     *
     * `sells_online` is deliberately NOT just the course's own flag: a Buy button with no receiving
     * account behind it strands the buyer on a checkout with nowhere to pay, so the site-wide fact
     * "this client has a live payment method" is folded in — by CourseSale, the same rule publishing
     * and checkout apply — rather than in the template.
     *
     * `available` is the whole answer: false for a published course with no door open (or nothing
     * in it, or nothing in it that can be opened yet), which stays on the site but must be shown as
     * not on sale.
     *
     * @return array<string,bool>
     */
    private function channels(object $c, bool $acceptsPayments, bool $hasLessons, bool $hasReadyLesson): array
    {
        $sale = CourseSale::state($c, $acceptsPayments, $hasLessons, $hasReadyLesson);

        return [
            'checkout_enabled' => $sale['checkout_enabled'],
            'code_enabled' => $sale['code_enabled'],
            'sells_online' => $sale['sells_online'],
            'available' => $sale['available'],
        ];
    }

    /**
     * A jsonb list column as a clean list of strings. Postgres hands it back as a JSON string; a
     * malformed or absent value degrades to `[]` so a sales block is hidden rather than half-drawn.
     *
     * @return list<string>
     */
    private function jsonList(mixed $value): array
    {
        $decoded = is_array($value) ? $value : (is_string($value) ? json_decode($value, true) : null);
        if (! is_array($decoded)) {
            return [];
        }

        return array_values(array_filter(
            array_map(fn ($v): string => is_string($v) ? trim($v) : '', $decoded),
            fn (string $v): bool => $v !== '',
        ));
    }

    /** GET /api/learn/courses/{slug} — a course's public outline (preview lessons carry content). */
    public function show(string $slug): JsonResponse
    {
        $academyId = $this->currentAcademyId();

        $course = DB::table('courses')
            ->where('slug', $slug)
            ->where('status', 'PUBLISHED')
            ->whereNull('deleted_at')
            ->first([
                'id', 'title', 'slug', 'subtitle', 'description', 'cover_image_path', 'price_minor', 'compare_at_minor',
                'published_at', 'updated_at', 'checkout_enabled', 'code_enabled',
                'level', 'category', 'outcomes', 'requirements', 'audience',
            ]);
        if ($course === null) {
            Refusal::because('course_not_found', 'Course not found.', 404);
        }

        // Real social proof for the sales page — an actual enrolment count, never an invented one.
        // The site renders it only when it is worth showing, so a brand-new course reads as new.
        $learners = (int) DB::table('enrollments')
            ->where('course_id', $course->id)
            ->where('status', 'ACTIVE')
            ->count();

        $sections = $this->outline((string) $course->id, includeContent: false);
        $hasLessons = collect($sections)->contains(fn (array $s): bool => $s['lessons'] !== []);
        // Never memoised on the instance: Laravel caches the controller on the Route, so a property
        // would serve a stale "yes" after the client switched their last method off.
        $methods = CourseSale::activeMethodTypes($academyId);
        // The outline lists every lesson, including a video still being processed; the sale turns
        // on whether one of them can be opened.
        $channels = $this->channels(
            $course,
            $methods !== [],
            $hasLessons,
            $hasLessons && CourseSale::hasReadyLesson((string) $course->id),
        );

        return response()->json([
            'course' => [
                'id' => (string) $course->id,
                'title' => (string) $course->title,
                'slug' => (string) $course->slug,
                'subtitle' => $course->subtitle,
                'description' => $course->description,
                'cover_image_path' => LmsMedia::coverUrl($course->cover_image_path),
                'share_image_url' => ShareCover::url($academyId, 'course', (string) $course->id, $course->cover_image_path),
                'learner_count' => $learners,
                'published_at' => $this->iso($course->published_at),
                'updated_at' => $this->iso($course->updated_at),
                'price_minor' => (int) $course->price_minor,
                'compare_at_minor' => $this->priceBefore($course),
                'currency' => $this->academyCurrency($academyId),
                'is_free' => (int) $course->price_minor === 0,
                'level' => $course->level,
                'category' => $course->category,
                // "What you'll learn" / "You'll need" / "This is for you if…" — empty lists are the
                // normal state and the sales page hides those blocks entirely (docs/lms/09 §4).
                'outcomes' => $this->jsonList($course->outcomes),
                'requirements' => $this->jsonList($course->requirements),
                'audience' => $this->jsonList($course->audience),
                // The ways to pay that are really live, so the page names those and no others.
                // Types only — the account each one pays into is shown at checkout, after sign-in.
                'payment_methods' => $channels['sells_online'] ? $methods : [],
                // The page lists a certificate among what the course gives only when it gives one.
                'certificate' => (bool) CertificateSettings::forCourse($academyId, (string) $course->id)->enabled,
            ] + $channels,
            'sections' => $sections,
        ]);
    }
}
