<?php

declare(strict_types=1);

namespace App\Http\Controllers\Learner\Concerns;

use App\Models\Learner;
use App\Support\Lms\Refusal;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Shared helpers for the LMS public-site (learner) controllers. The academy is already in tenant
 * context (ResolveAcademyContext, from the subdomain) and the authenticated learner — on protected
 * routes — is stashed on the request (EnsureLearner). RLS scopes every query to the academy.
 */
trait InteractsWithLearner
{
    /** The academy this public request is scoped to (resolved from the subdomain). */
    protected function currentAcademyId(): string
    {
        $id = (string) request()->attributes->get('lms_academy_id', '');
        if ($id === '') {
            abort(404, 'Unknown course site.');
        }

        return $id;
    }

    /** The academy's billing currency (ISO 4217) — the denomination of every course price. */
    protected function academyCurrency(string $academyId): string
    {
        return (string) (DB::table('academies')
            ->where('id', $academyId)
            ->value('default_currency') ?? 'USD');
    }

    /** The authenticated learner (only on `learner.auth` routes). */
    protected function learner(): Learner
    {
        $learner = request()->attributes->get('learner');
        if (! $learner instanceof Learner) {
            Refusal::because('sign_in_required', 'Sign in to continue.', 401);
        }

        return $learner;
    }

    /** Does the current learner hold an ACTIVE enrollment in $courseId? */
    protected function isEnrolled(string $courseId): bool
    {
        return DB::table('enrollments')
            ->where('learner_id', $this->learner()->getKey())
            ->where('course_id', $courseId)
            ->where('status', 'ACTIVE')
            ->exists();
    }

    /** ACTIVE enrollment in $courseId for the current learner, or 403 — the gate the whole LMS turns on. */
    protected function assertEnrolled(string $courseId): void
    {
        if (! $this->isEnrolled($courseId)) {
            Refusal::because('not_enrolled', 'You do not have access to this course.', 403);
        }
    }

    /** ISO-8601 UTC (or null). */
    protected function iso(mixed $value): ?string
    {
        return $value === null ? null : Carbon::parse($value)->utc()->toIso8601String();
    }

    /**
     * The trainer's "price before", or null when there is nothing to cross out: none was written, or it
     * is not above today's price. A page that gets a number may draw it; it never has to compare.
     */
    protected function priceBefore(object $item): ?int
    {
        $before = $item->compare_at_minor ?? null;

        return $before !== null && (int) $before > (int) $item->price_minor ? (int) $before : null;
    }
}
