<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Http\Controllers\Controller;
use App\Services\Lms\SiteStanding;
use App\Support\AuthContext;
use App\Support\Lms\ShareCover;
use App\Support\Tenancy;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;

/**
 * The share picture of a course or a book ({@see ShareCover}).
 *
 * PUBLIC and unsigned on purpose: a chat app asks for it with no session and no header of ours, at any
 * time after the link was sent. It shows only what the course site already shows everyone, so an item
 * that is not on the site (a draft, a deleted one, a closed site, another academy's) is a 404.
 */
final class CourseShareController extends Controller
{
    /** GET /api/learn-share/{academy}/{kind}/{id}.jpg */
    public function show(string $academy, string $kind, string $id): Response
    {
        $visitor = new AuthContext(userId: '', academyId: $academy, role: 'LEARNER', permissions: []);

        $key = Tenancy::withContext($visitor, fn (): ?string => SiteStanding::of($academy) === SiteStanding::CLOSED
            ? null
            : DB::table(ShareCover::KINDS[$kind])
                ->where('id', $id)
                ->where('academy_id', $academy)
                ->where('status', 'PUBLISHED')
                ->whereNull('deleted_at')
                ->value('cover_image_path'));

        $image = $key !== null && str_starts_with($key, 'lms/') ? ShareCover::render($key, $kind) : null;
        abort_if($image === null, 404);

        return response($image, 200, [
            'Content-Type' => 'image/jpeg',
            'X-Content-Type-Options' => 'nosniff',
            // A day, not for ever: the item can leave the site while its address stays the same.
            'Cache-Control' => 'public, max-age=86400',
        ]);
    }
}
