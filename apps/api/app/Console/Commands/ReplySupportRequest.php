<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\SupportRequests;
use App\Support\Tenancy;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Reply to one of an academy's support requests from the server, exactly as the Super Admin inbox's
 * reply does ({@see \App\Http\Controllers\Admin\SupportInboxController::respond()}): the reply goes
 * under the request, the academy's badge lights, and `--status` moves the request with the reply.
 * The academy reads it as "the support team". The twin of `support:log`, for requests the academy
 * raised itself.
 *
 *   php artisan support:reply anamuslim 3 "The December bill is out: mark it paid." --status=DONE
 *   php artisan support:reply anamuslim 2 "Done — see Payroll → Substitutes." --status=DONE --body-file=/tmp/r2.txt
 */
final class ReplySupportRequest extends Command
{
    private const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000000';

    protected $signature = 'support:reply
        {academy : The academy id, its subdomain, or its exact name}
        {number : The request number on that academy\'s page (#3 → 3)}
        {body? : The reply, in words the academy understands}
        {--body-file= : Read the reply from this file instead (long or multi-line replies)}
        {--status= : Move the request with the reply: NEW, IN_PROGRESS, WAITING, DONE or REJECTED}';

    protected $description = 'Reply to an academy\'s support request (and optionally move its status).';

    public function handle(): int
    {
        $file = $this->option('body-file');
        $body = trim($file !== null ? (string) @file_get_contents((string) $file) : (string) $this->argument('body'));
        $status = $this->option('status') !== null ? strtoupper((string) $this->option('status')) : null;

        if ($status !== null && ! in_array($status, SupportRequests::ADMIN_STATUSES, true)) {
            $this->error('--status must be one of: '.implode(', ', SupportRequests::ADMIN_STATUSES).'.');

            return self::FAILURE;
        }
        if ($body === '' || mb_strlen($body) > SupportRequests::MAX_BODY) {
            $this->error('The reply must be 1–'.SupportRequests::MAX_BODY.' characters.');

            return self::FAILURE;
        }

        $academy = DB::transaction(function () {
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
            $needle = (string) $this->argument('academy');

            return DB::table('academies')
                ->where(fn ($q) => $q->whereRaw('id::text = ?', [$needle])->orWhere('subdomain', $needle)->orWhere('name', $needle))
                ->first(['id', 'name']);
        });
        if ($academy === null) {
            $this->error("No academy '{$this->argument('academy')}'.");

            return self::FAILURE;
        }

        $ctx = new AuthContext(userId: self::SYSTEM_USER_ID, academyId: (string) $academy->id, role: 'SUPER_ADMIN', permissions: []);
        $result = Tenancy::withContext($ctx, function () use ($academy, $body, $status): string {
            $r = DB::table('support_requests')
                ->where('academy_id', (string) $academy->id)
                ->where('number', (int) $this->argument('number'))
                ->lockForUpdate()
                ->first();
            if ($r === null) {
                return 'missing';
            }
            if (in_array((string) $r->status, ['CANCELLED'], true)) {
                return 'cancelled';
            }

            $to = $status === $r->status ? null : $status;

            DB::table('support_request_messages')->insert([
                'academy_id' => $r->academy_id,
                'request_id' => $r->id,
                'side' => 'ADMIN',
                'author_id' => null,
                'author_name' => 'support:reply',
                'body' => $body,
                'internal' => false,
                'status_from' => $to !== null ? $r->status : null,
                'status_to' => $to,
                'attachments' => '[]',
            ]);
            DB::table('support_requests')->where('id', $r->id)->update([
                ...($to !== null ? SupportRequests::statusPatch($r, $to) : []),
                'unread_by_admin' => false,
                'unread_by_academy' => true,
                'last_activity_at' => DB::raw('now()'),
                'updated_at' => DB::raw('now()'),
            ]);

            if ($to !== null) {
                Audit::log('support.request_status', 'support_request', (string) $r->id, (string) $r->academy_id, Audit::SYSTEM_ACTOR_ID, 'SUPER_ADMIN',
                    after: ['status' => $to, 'via' => 'support:reply'], before: ['status' => $r->status]);
            }

            return $to ?? (string) $r->status;
        });

        if ($result === 'missing') {
            $this->error("{$academy->name} has no request #{$this->argument('number')}.");

            return self::FAILURE;
        }
        if ($result === 'cancelled') {
            $this->error('The academy withdrew that request.');

            return self::FAILURE;
        }

        $this->info("Replied on #{$this->argument('number')} for {$academy->name} [{$result}]");

        return self::SUCCESS;
    }
}
