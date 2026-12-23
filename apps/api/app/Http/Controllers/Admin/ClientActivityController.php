<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;

/**
 * Super Admin → client file → «سجل النشاط»: what WE did to this client's account, newest first.
 *
 *   GET /admin/clients/{id}/activity?limit=
 *
 * Read from the client's own audit log, under its own row-level security, and kept to the actions of the
 * platform on the account itself ({@see self::ACTIONS}). The work a Super Admin did while inside the
 * academy (a lesson marked, an invoice changed) belongs to the academy's log and is not repeated here,
 * nor is anything its own staff did.
 */
final class ClientActivityController extends Controller
{
    /** The panel writes each of these in words (`platform.activity` in the web messages). */
    public const ACTIONS = [
        'academy.create', 'academy.configure', 'academy.suspend', 'academy.reactivate', 'academy.profile',
        'admin.enter_academy',
        'client.whatsapp_only_created', 'client.trashed', 'client.restored', 'client.restore', 'client.tool_run',
        'user.invite', 'user.update', 'user.reset_password', 'user.deactivate', 'user.reactivate',
        'module_subscription.enabled', 'module_subscription.activated', 'module_subscription.trial_extended',
        'module_subscription.renewed', 'module_subscription.paused', 'module_subscription.ended',
        'module_subscription.features', 'module_subscription.updated',
        'whatsapp.session_connect', 'whatsapp.session_logout', 'whatsapp.connect_link_create',
        'whatsapp.api_key_create', 'whatsapp.api_key_revoke',
        'whatsapp.group_linked', 'whatsapp.group_updated', 'whatsapp.group_unlinked',
        'automation.settings_updated',
        'payment_settings.manage',
        'domain.added', 'domain.primary_set', 'domain.removed',
        'lms.limits_set', 'lms.subdomain_set', 'lms.course_moderated', 'lms.learner_moderated',
        'support.request_logged',
    ];

    public function index(Request $request, string $id): JsonResponse
    {
        Gate::authorize('platform.manage');
        abort_if(DB::table('academies')->where('id', $id)->doesntExist(), 404, 'Client not found.');
        $limit = (int) ($request->validate(['limit' => ['nullable', 'integer', 'min:1', 'max:200']])['limit'] ?? 50);

        $ctx = app(AuthContext::class);
        $inside = new AuthContext(userId: $ctx->userId, academyId: $id, role: 'SUPER_ADMIN', permissions: $ctx->permissions);

        $rows = Tenancy::withContext($inside, fn () => DB::table('audit_log as al')
            ->leftJoin('users as u', 'u.id', '=', 'al.actor_user_id')
            ->where('al.academy_id', $id)
            ->where('al.actor_role', 'SUPER_ADMIN')
            ->whereIn('al.action', self::ACTIONS)
            ->orderByDesc('al.created_at')
            ->orderByDesc('al.id')
            ->limit($limit)
            ->get(['al.id', 'al.action', 'u.full_name as actor', 'al.after', 'al.created_at']));

        return response()->json(['rows' => $rows->map(function (object $row): array {
            $after = json_decode((string) $row->after, true);
            $after = is_array($after) ? $after : [];

            return [
                'id' => (string) $row->id,
                'action' => $row->action,
                'actor' => $row->actor,
                // The two details worth a line of their own; the rest of the entry stays in the full log.
                'module' => is_string($after['module'] ?? null) ? $after['module'] : null,
                'reason' => is_string($after['reason'] ?? null) && trim($after['reason']) !== '' ? $after['reason'] : null,
                'created_at' => Carbon::parse($row->created_at)->toIso8601String(),
            ];
        })->all()]);
    }
}
