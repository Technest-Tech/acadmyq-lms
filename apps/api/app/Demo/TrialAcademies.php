<?php

declare(strict_types=1);

namespace App\Demo;

use App\Services\ClientPurge;
use App\Services\ModuleBilling;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use Throwable;

/**
 * A sales lead's own trial academy: one of the demo academies ({@see QuranDemo}, {@see CentreDemo})
 * built under the lead's academy name, at its own address, on a few days' trial.
 *
 * The only academies this may create or delete are the ones a `sales_leads` row has reserved:
 * {@see reserve()} writes a brand-new id there, {@see assertReserved()} refuses any other id, and
 * {@see purge()} refuses an academy that has stopped being a trial (a lead who subscribed keeps
 * their account, and nothing here may ever remove a paying client).
 */
final class TrialAcademies
{
    public const KINDS = [
        DemoAcademies::QURAN => QuranDemo::class,
        DemoAcademies::CENTRE => CentreDemo::class,
    ];

    /** How much history a trial is built with: last month closed, this month running. */
    public const MONTHS = 1;

    public function __construct(private readonly ClientPurge $purge, private readonly ModuleBilling $modules) {}

    /** Refuse an academy id that no lead's trial is waiting to be built on. */
    public static function assertReserved(string $academyId): void
    {
        $ok = self::asPlatform(fn (): bool => DB::table('sales_leads')
            ->where('trial_academy_id', $academyId)->where('trial_status', 'BUILDING')->exists()
            && ! DB::table('academies')->where('id', $academyId)->exists());

        if (! $ok) {
            throw new InvalidArgumentException("Refusing to build on academy {$academyId}: no sales lead has reserved it for a trial.");
        }
    }

    /**
     * Reserve a trial for a lead: a new academy id, its address and its login. Nothing is built yet.
     *
     * @return object the lead row, now BUILDING
     */
    public function reserve(string $leadId, string $kind, string $academyName): object
    {
        if (! isset(self::KINDS[$kind])) {
            throw new InvalidArgumentException("Unknown trial kind {$kind}.");
        }

        return self::asPlatform(function () use ($leadId, $kind, $academyName): object {
            $lead = DB::table('sales_leads')->where('id', $leadId)->lockForUpdate()->first();
            if ($lead === null) {
                abort(404, 'Lead not found.');
            }
            if ($lead->trial_academy_id !== null && $lead->trial_status !== 'FAILED') {
                throw ValidationException::withMessages(['trial' => 'This lead already has a trial account.']);
            }

            do {
                $subdomain = 'try-'.Str::lower(Str::random(6));
            } while (DB::table('academies')->where('subdomain', $subdomain)->exists()
                || DB::table('sales_leads')->where('trial_subdomain', $subdomain)->exists());

            DB::table('sales_leads')->where('id', $leadId)->update([
                'trial_academy_id' => (string) Str::uuid(),
                'trial_kind' => $kind,
                'trial_status' => 'BUILDING',
                'trial_name' => trim($academyName),
                'trial_subdomain' => $subdomain,
                'trial_email' => 'owner@'.$subdomain.'.demo',
                'trial_password' => self::password(),
                'trial_expires_at' => null,
                'trial_error' => null,
                'updated_at' => now(),
            ]);

            return DB::table('sales_leads')->where('id', $leadId)->first();
        });
    }

    /**
     * Build the reserved trial and start its clock. Never throws: a failure is written on the lead
     * (FAILED + why) so the page can show it and offer a retry.
     */
    public function build(string $leadId, bool $webTrial = false): void
    {
        $lead = self::asPlatform(fn () => DB::table('sales_leads')->where('id', $leadId)->first());
        if ($lead === null || $lead->trial_status !== 'BUILDING' || $lead->trial_academy_id === null) {
            return;
        }

        $academyId = (string) $lead->trial_academy_id;
        $class = self::KINDS[(string) $lead->trial_kind];
        $days = $webTrial ? 5 : (int) config('billing.trial_days', 5);

        try {
            $identity = new TrialIdentity((string) $lead->trial_name, (string) $lead->trial_subdomain, (string) $lead->trial_password);
            (new $class($academyId, CarbonImmutable::now(), self::MONTHS, $identity))->build();

            // The demo is built live and paid so its history can close months; from here on it is
            // a trial like any other, and the nightly sweep suspends it when the days run out.
            $sub = Tenancy::withContext(
                new AuthContext(Audit::SYSTEM_ACTOR_ID, $academyId, 'SUPER_ADMIN', []),
                function () use ($academyId, $days, $webTrial, $lead) {
                    $sub = $this->modules->startTrial($academyId, 'MANAGEMENT', $days);
                    // The demo writes a recent sign-in for its owner. Nobody has opened this account yet,
                    // and the sales page reads this to see who never did.
                    DB::table('users')->where('academy_id', $academyId)->update(['last_login_at' => null]);
                    if ($webTrial) {
                        if ($lead->trial_kind === 'quran') {
                            $this->modules->setDisabledFeatures($academyId, 'MANAGEMENT', [], ['modern_look']);
                        }
                        DB::table('module_subscriptions')->where('id', $sub->id)->update([
                            'overrides' => DB::raw(<<<'SQL'
                                coalesce(overrides, '{}'::jsonb) || '{"web_trial":true}'::jsonb
                                SQL),
                        ]);
                    }

                    return $sub;
                },
            );

            self::asPlatform(function () use ($leadId, $lead, $sub): void {
                DB::table('sales_leads')->where('id', $leadId)->update([
                    'trial_status' => 'READY',
                    'trial_expires_at' => $sub->trial_end,
                    'trial_error' => null,
                    // Opening a trial is the stage, unless the lead is already further along.
                    'stage' => in_array($lead->stage, ['NEW', 'QUALIFIED'], true) ? 'TRIAL' : $lead->stage,
                    'updated_at' => now(),
                ]);
                DB::table('sales_lead_events')->insert([
                    'lead_id' => $leadId,
                    'kind' => 'TRIAL',
                    'body' => 'Trial account ready: '.$lead->trial_name.' ('.$lead->trial_subdomain.')',
                ]);
            });
        } catch (Throwable $e) {
            Log::error('Sales trial build failed', ['lead' => $leadId, 'academy' => $academyId, 'error' => $e->getMessage()]);
            // The build is one transaction, so nothing of the academy is left behind.
            self::asPlatform(fn () => DB::table('sales_leads')->where('id', $leadId)->update([
                'trial_status' => 'FAILED',
                'trial_error' => Str::limit($e->getMessage(), 500),
                'updated_at' => now(),
            ]));
        }
    }

    /**
     * Delete a lead's trial academy and everything in it, then forget it on the lead.
     *
     * @return array<string, int> rows removed per table (empty when nothing had been built)
     */
    public function purge(string $leadId, AuthContext $actor): array
    {
        $lead = self::asPlatform(fn () => DB::table('sales_leads')->where('id', $leadId)->first());
        if ($lead === null) {
            abort(404, 'Lead not found.');
        }
        if ($lead->trial_academy_id === null) {
            return [];
        }

        $academyId = (string) $lead->trial_academy_id;
        $academy = self::asPlatform(fn () => DB::table('academies')->where('id', $academyId)->first(['id', 'subdomain', 'client_type']));

        $removed = [];
        if ($academy !== null) {
            // Two proofs it is still the throwaway we built: the address we gave it, and a
            // management module that is still on trial (or lapsed), never live and paid.
            $sub = Tenancy::withContext(
                new AuthContext($actor->userId, $academyId, 'SUPER_ADMIN', []),
                fn () => $this->modules->current($academyId, 'MANAGEMENT'),
            );
            $paying = $sub !== null && $sub->status === 'ACTIVE' && ! $sub->is_trial;
            // A trial is only ever a sample of the management system. Any other kind of client at
            // this id is somebody's own account (a trainer's course platform, say), whatever its
            // subscription says.
            $ours = (string) $academy->client_type === 'MANAGEMENT';
            if ((string) $academy->subdomain !== (string) $lead->trial_subdomain || $paying || ! $ours) {
                throw ValidationException::withMessages([
                    'trial' => 'This account is no longer a trial (it was activated or renamed). Delete it from the client page if you really mean to.',
                ]);
            }

            if (DemoAcademies::smallDatabase()) {
                DB::statement('analyze');
            }
            $removed = $this->purge->purge($academyId, $actor);
        }

        self::asPlatform(function () use ($leadId, $lead): void {
            DB::table('sales_leads')->where('id', $leadId)->update([
                'trial_academy_id' => null, 'trial_kind' => null, 'trial_status' => null, 'trial_name' => null,
                'trial_subdomain' => null, 'trial_email' => null, 'trial_password' => null,
                'trial_expires_at' => null, 'trial_error' => null, 'updated_at' => now(),
            ]);
            DB::table('sales_lead_events')->insert([
                'lead_id' => $leadId,
                'kind' => 'TRIAL',
                'body' => 'Trial account deleted: '.$lead->trial_name,
            ]);
        });

        return $removed;
    }

    /** Easy to read out and to type on a phone: no look-alike characters. */
    private static function password(): string
    {
        $alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
        $out = '';
        for ($i = 0; $i < 8; $i++) {
            $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
        }

        return 'Try-'.$out;
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private static function asPlatform(callable $fn): mixed
    {
        return DB::transaction(function () use ($fn) {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            return $fn();
        });
    }
}
