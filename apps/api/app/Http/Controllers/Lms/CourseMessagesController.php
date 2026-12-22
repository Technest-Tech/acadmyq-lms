<?php

declare(strict_types=1);

namespace App\Http\Controllers\Lms;

use App\Http\Controllers\Controller;
use App\Http\Controllers\Lms\Concerns\InteractsWithLms;
use App\Services\Lms\LmsWhatsApp;
use App\Support\Audit;
use App\Support\AuthContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * The trainer's switch for order messages on WhatsApp ({@see LmsWhatsApp}). The number itself is
 * paired on `/api/academy/whatsapp`; both are the owner's (`settings.manage`) and both exist only for
 * a client holding the WhatsApp module.
 */
final class CourseMessagesController extends Controller
{
    use InteractsWithLms;

    /** GET /api/courses/whatsapp-messages */
    public function show(): JsonResponse
    {
        Gate::authorize('settings.manage');

        return response()->json(['enabled' => LmsWhatsApp::enabled($this->currentAcademyId())]);
    }

    /** PUT /api/courses/whatsapp-messages {enabled} */
    public function update(Request $request): JsonResponse
    {
        Gate::authorize('settings.manage');
        $academyId = $this->currentAcademyId();
        $enabled = (bool) $request->validate(['enabled' => ['required', 'boolean']])['enabled'];

        $before = LmsWhatsApp::enabled($academyId);
        DB::table('academy_automation_settings')->upsert(
            [['academy_id' => $academyId, 'course_messages_enabled' => $enabled, 'updated_at' => now()]],
            ['academy_id'],
            ['course_messages_enabled', 'updated_at'],
        );

        if ($before !== $enabled) {
            $ctx = app(AuthContext::class);
            Audit::log('course.whatsapp_messages', 'academy', $academyId, $academyId, $ctx->userId, $ctx->role,
                after: ['enabled' => $enabled], before: ['enabled' => $before]);
        }

        return response()->json(['enabled' => $enabled]);
    }
}
