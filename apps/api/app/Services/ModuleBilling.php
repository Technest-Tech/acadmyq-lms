<?php

declare(strict_types=1);

namespace App\Services;

use App\Support\AcademySuspension;
use App\Support\FeatureCatalog;
use App\Support\ModuleSubscriptionBackfill;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Per-module subscription engine (R1, docs/superadmin-modules/04-CLIENT-FIRST-REDESIGN §5) — THE
 * single writer of `module_subscriptions` lifecycle state. Each (client, module) pair holds at most
 * one live row (M-SUB-2); its `is_trial`/`trial_start`/`trial_end` are the ONLY trial clock for that
 * module, and its status drives scoped suspension (M-BILL-2): a PAUSED module contributes nothing to
 * entitlement while the client's other modules keep working.
 *
 * Legacy write-through mirrors (dropped in R5): after every mutation, syncLegacy() re-derives
 * `academies.plan_id`, the `academies.video_*` columns and the live `academy_subscriptions` row from
 * the module subs — the INVERSE of the Phase-1/2b ModuleSubscriptionBackfill direction — so every
 * not-yet-rewired admin read (billing overview, video oversight, owner /my-subscription) stays
 * correct through the transition. The mirrored legacy total is the SUM of the client's module totals
 * (one client, one bill — M-BILL-1); per-module invoice line items land with the R3 billing rebuild.
 *
 * Like AcademyBilling, every method assumes it runs INSIDE the target academy's tenant context so
 * RLS admits the writes, and the CALLER writes the audit entry (it knows the actor).
 */
final class ModuleBilling
{
    /**
     * The sellable modules (05-MODULES-NOT-PACKAGES §2). CRM is deliberately absent: it is a FEATURE
     * of the management system now, switchable per client, not something a client subscribes to.
     */
    public const MODULES = ['MANAGEMENT', 'VIDEO', 'WHATSAPP', 'LMS'];

    /** Add-on feature_keys attributed to a non-MANAGEMENT module for pricing. */
    private const ADDON_MODULE = [
        'video.conferencing' => 'VIDEO',
        'whatsapp.automation' => 'WHATSAPP',
    ];

    // ── reads ────────────────────────────────────────────────────────────────

    /** The live (non-ENDED) subscription for one module, or null. Never creates a row. */
    public function current(string $academyId, string $module): ?object
    {
        return DB::table('module_subscriptions')
            ->where('academy_id', $academyId)
            ->where('module', $module)
            ->where('status', '<>', 'ENDED')
            ->first();
    }

    /** Every live (non-ENDED) module subscription for the client. */
    public function all(string $academyId): Collection
    {
        return DB::table('module_subscriptions')
            ->where('academy_id', $academyId)
            ->where('status', '<>', 'ENDED')
            ->orderBy('module')
            ->get();
    }

    /**
     * The client's primary module — the one whose plan mirrors to `academies.plan_id`: MANAGEMENT
     * when present, else VIDEO (a MEET video-only client), else whatever single module it has.
     */
    public function primaryModule(string $academyId): string
    {
        $modules = $this->all($academyId)->pluck('module')->all();

        if (in_array('MANAGEMENT', $modules, true)) {
            return 'MANAGEMENT';
        }
        if (in_array('VIDEO', $modules, true)) {
            return 'VIDEO';
        }

        return $modules[0] ?? 'MANAGEMENT';
    }

    // ── lifecycle (one writer per fact: these methods, nowhere else) ─────────

    /**
     * Enable a module for a client: create (or re-point) its live subscription on $planId, starting
     * either a trial (default length from config) or an immediately-active paid period. Restores a
     * suspended client's access — enabling a module is an explicit Super Admin grant.
     */
    public function enable(
        string $academyId,
        string $module,
        bool $trial,
        ?int $trialDays = null,
        ?int $priceMinor = null,
        ?string $currency = null,
        ?string $interval = null,
    ): object {
        $this->assertModule($module);
        $this->assertModuleAllowedForClient($academyId, $module);

        $sub = $this->ensure($academyId, $module);
        $now = now();

        if ($trial) {
            $days = $trialDays ?? (int) config('billing.trial_days', 5);
            $update = [
                'status' => 'ACTIVE',
                'is_trial' => true,
                'trial_start' => $now,
                'trial_end' => $now->copy()->addDays($days),
                'updated_at' => $now,
            ];
        } else {
            $update = [
                'status' => 'ACTIVE',
                'is_trial' => false,
                'trial_start' => null,
                'trial_end' => null,
                'activated_at' => $sub->activated_at ?? $now,
                'current_period_start' => $now,
                'current_period_end' => $this->periodEnd($now, (string) ($interval ?? $sub->billing_interval)),
                'updated_at' => $now,
            ];
        }

        // The price of a module is the client's own number (§5) — no catalog in between.
        if ($priceMinor !== null) {
            $update['base_price_minor'] = $priceMinor;
        }
        if ($currency !== null) {
            $update['currency'] = strtoupper($currency);
        }
        if ($interval !== null) {
            $update['billing_interval'] = $interval;
        }

        // Video's legacy force-switch must not survive an explicit enable: an academy someone once
        // disabled from the video ops screen would otherwise stay dark after being sold the module.
        if ($module === 'VIDEO') {
            $ov = $this->decodeOverrides($sub->overrides);
            unset($ov['access'], $ov['trialEnd']);
            $update['overrides'] = $ov === [] ? null : json_encode($ov);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $this->recompute($academyId);
        $this->restoreAccess($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Set what this client pays for this module (§5): its own base price, currency and interval.
     * Absent arguments leave the stored value alone, so repricing a module never disturbs its
     * lifecycle. A live sub is required — pricing a module nobody enabled is meaningless.
     */
    public function setPricing(
        string $academyId,
        string $module,
        ?int $priceMinor = null,
        ?string $currency = null,
        ?string $interval = null,
    ): ?object {
        $this->assertModule($module);
        $sub = $this->current($academyId, $module);
        if ($sub === null) {
            return null;
        }

        $update = ['updated_at' => now()];
        if ($priceMinor !== null) {
            $update['base_price_minor'] = $priceMinor;
        }
        if ($currency !== null) {
            $update['currency'] = strtoupper($currency);
        }
        if ($interval !== null) {
            $update['billing_interval'] = $interval;
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $this->recompute($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Switch individual FEATURES off for this one client (§4) — the whole point of the model: a
     * module grants everything it owns, and this list is the exception. Keys outside the module's
     * own capability set are rejected, so a typo can never silently disable nothing (or something
     * belonging to another module).
     *
     * Passing an empty list restores the module's full feature set — except the OPT-IN features
     * (FeatureCatalog::OPT_IN_CAPABILITIES), which are only ever switched on by naming them in
     * `$enabled`. `$enabled` null leaves them exactly as they are, so no caller can turn one on by
     * accident; naming one in `$disabled` switches it off.
     *
     * @param  list<string>  $disabled
     * @param  list<string>|null  $enabled
     */
    public function setDisabledFeatures(string $academyId, string $module, array $disabled, ?array $enabled = null): ?object
    {
        $this->assertModule($module);

        $owned = FeatureCatalog::capabilitiesOfModule($module);
        $unknown = array_values(array_diff([...$disabled, ...($enabled ?? [])], $owned));
        if ($unknown !== []) {
            throw ValidationException::withMessages([
                'features' => ['Not features of the '.$module.' module: '.implode(', ', $unknown).'.'],
            ]);
        }

        $sub = $this->current($academyId, $module);
        if ($sub === null) {
            return null;
        }

        $ov = $this->decodeOverrides($sub->overrides);

        // An opt-in feature is stored the other way round — ON only while it is listed in
        // `overrides.enabled` — so a client nobody touched keeps it off.
        $optIn = array_values(array_intersect($owned, FeatureCatalog::OPT_IN_CAPABILITIES));
        $wasEnabled = array_values(array_intersect($optIn, (array) ($ov['enabled'] ?? [])));
        $enabled = array_values(array_diff(
            $enabled === null ? $wasEnabled : array_values(array_intersect($optIn, $enabled)),
            $disabled,
        ));
        $disabled = array_values(array_unique(array_diff(array_intersect($owned, $disabled), $optIn))); // stable catalog order
        if ($disabled !== []) {
            $ov['disabled'] = $disabled;
        } else {
            unset($ov['disabled']);
        }
        if ($enabled !== []) {
            $ov['enabled'] = $enabled;
        } else {
            unset($ov['enabled']);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'overrides' => $ov === [] ? null : json_encode($ov),
            'updated_at' => now(),
        ]);

        // Accounting switched on: the academy's existing payments become receipts so its invoices
        // can be kept by them. Switched off: the invoices go back to the classic "mark paid".
        if (in_array('accounting', $optIn, true)) {
            $nowOn = in_array('accounting', $enabled, true);
            if ($nowOn !== in_array('accounting', $wasEnabled, true)) {
                $nowOn ? app(Ledger::class)->adopt($academyId) : app(Ledger::class)->release($academyId);
            }
        }

        return $this->current($academyId, $module);
    }

    /** The client's type (§2); MANAGEMENT for anything unreadable, matching the column default. */
    public function clientType(string $academyId): string
    {
        return (string) (DB::table('academies')->where('id', $academyId)->value('client_type') ?? 'MANAGEMENT');
    }

    /**
     * A client only ever holds the modules its TYPE allows (§2) — a school never gets the course
     * platform, a WhatsApp-only client never gets the management system. Enforced here so no
     * controller, seeder or script can quietly produce a client shape the panel cannot render.
     */
    public function assertModuleAllowedForClient(string $academyId, string $module): void
    {
        $type = $this->clientType($academyId);
        if (! FeatureCatalog::moduleAllowedForType($type, $module)) {
            throw ValidationException::withMessages([
                'module' => ["A {$type} client cannot hold the {$module} module."],
            ]);
        }
    }

    /** Change the module's plan (same-module plans only); lifecycle/trial state is untouched. */
    public function changePlan(string $academyId, string $module, ?string $planId): object
    {
        $this->assertModule($module);
        if ($planId !== null) {
            $this->assertPlanBelongs($planId, $module);
        }

        $sub = $this->ensure($academyId, $module);
        $update = ['plan_id' => $planId, 'updated_at' => now()];

        // A non-primary VIDEO sub's plan doubles as its tier (limits come from overrides.tierPlanId).
        if ($module === 'VIDEO' && $this->primaryModule($academyId) !== 'VIDEO') {
            $ov = $this->decodeOverrides($sub->overrides);
            if ($planId !== null) {
                $ov['tierPlanId'] = $planId;
            } else {
                unset($ov['tierPlanId']);
            }
            $update['overrides'] = $ov === [] ? null : json_encode($ov);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $this->recompute($academyId);

        return $this->current($academyId, $module);
    }

    /** (Re)start the module's trial window ending in $days (default from config). */
    public function startTrial(string $academyId, string $module, ?int $days = null): object
    {
        $this->assertModule($module);
        $sub = $this->ensure($academyId, $module);
        $days ??= (int) config('billing.trial_days', 5);
        $now = now();

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'status' => 'ACTIVE',
            'is_trial' => true,
            'trial_start' => $now->toIso8601String(),
            'trial_end' => $now->copy()->addDays($days)->toIso8601String(),
            'updated_at' => $now,
        ]);

        $this->recompute($academyId);
        $this->restoreAccess($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Extend the module's trial by $days from its current end (or from now when already lapsed),
     * re-activating a paused sub and restoring a suspended client's access — matching the legacy
     * extendTrial semantics the Super Admin already relies on.
     */
    public function extendTrial(string $academyId, string $module, int $days): object
    {
        $this->assertModule($module);
        $sub = $this->ensure($academyId, $module);

        $base = $sub->trial_end !== null ? Carbon::parse($sub->trial_end) : now();
        if ($base->isPast()) {
            $base = now();
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'status' => 'ACTIVE',
            'is_trial' => true,
            'trial_start' => $sub->trial_start ?? now(),
            'trial_end' => $base->copy()->addDays($days),
            'updated_at' => now(),
        ]);

        $this->recompute($academyId);
        $this->restoreAccess($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Convert the module's trial (or paused sub) to live paid and open its first period.
     *
     * A module that is already paid and inside a running period keeps that period: activating it
     * again (a second click, an agreement saved twice) must never throw away time the client paid
     * for. Lengthening a paid period is {@see renew()}'s job, once per payment. A trial, a paused
     * module, or a paid one whose period has run out still opens a fresh period from now.
     *
     * Period dates are bound with their offset: a bare Carbon lands hours off under a database
     * session that is not on UTC.
     */
    public function activate(string $academyId, string $module): object
    {
        $this->assertModule($module);
        $sub = $this->ensure($academyId, $module);
        $now = now();

        $update = [
            'status' => 'ACTIVE',
            'is_trial' => false,
            'activated_at' => $sub->activated_at ?? $now->toIso8601String(),
            'updated_at' => $now,
        ];
        if (! $this->inRunningPaidPeriod($sub, $now)) {
            $update['current_period_start'] = $now->toIso8601String();
            $update['current_period_end'] = $this->periodEnd($now, (string) $sub->billing_interval)->toIso8601String();
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $this->recompute($academyId);
        $this->restoreAccess($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Renew a paid module for one more interval (docs/lms/v1 V1-07): the Super Admin records that
     * the client paid for the next period.
     *
     * The new period runs from the LATER of now and the current end: renewed early, a whole interval
     * is added to what is left; renewed late (the period already ran out), it starts on the day the
     * renewal is recorded and the days in between are not charged back.
     *
     * `$reference` names what the renewal answers (the payment in the book, or the key the Super
     * Admin screen made for one click). The same reference for the same client and module is ONE
     * renewal: sent again it changes nothing and answers with that renewal (`replayed`), even if the
     * module was paused since. Renewals of one module take turns at an advisory lock, so two at the
     * same moment neither extend twice nor overwrite each other's end; the unique index on the
     * reference is the floor under the lock.
     *
     * Only an ACTIVE paid module is renewed: a trial is converted with {@see activate()}, and a
     * paused one is resumed first — a renewal never lifts a pause, and never touches the client's
     * own status (an administrative suspension stays what it is). Null when the client holds no
     * live sub for the module.
     *
     * @return array{subscription: ?object, renewal: object, replayed: bool}|null
     */
    public function renew(string $academyId, string $module, string $reference, ?string $actorId): ?array
    {
        $this->assertModule($module);
        $reference = trim($reference);
        if ($reference === '' || mb_strlen($reference) > 120) {
            throw ValidationException::withMessages(['reference' => ['A renewal needs a reference of at most 120 characters.']]);
        }

        try {
            return DB::transaction(fn (): ?array => $this->applyRenewal($academyId, $module, $reference, $actorId));
        } catch (UniqueConstraintViolationException) {
            // Only reachable by a writer that skipped the lock: the row it collided with is the answer.
            $done = $this->renewalByReference($academyId, $module, $reference);
            if ($done === null) {
                throw new \LogicException('A renewal collided on its reference but none was found.');
            }

            return ['subscription' => $this->current($academyId, $module), 'renewal' => $done, 'replayed' => true];
        }
    }

    /** @return array{subscription: ?object, renewal: object, replayed: bool}|null */
    private function applyRenewal(string $academyId, string $module, string $reference, ?string $actorId): ?array
    {
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', ["module-renewal:{$academyId}:{$module}"]);

        $done = $this->renewalByReference($academyId, $module, $reference);
        if ($done !== null) {
            return ['subscription' => $this->current($academyId, $module), 'renewal' => $done, 'replayed' => true];
        }

        $sub = DB::table('module_subscriptions')
            ->where('academy_id', $academyId)
            ->where('module', $module)
            ->where('status', '<>', 'ENDED')
            ->lockForUpdate()
            ->first();
        if ($sub === null) {
            return null;
        }
        if ($sub->status !== 'ACTIVE' || (bool) $sub->is_trial) {
            // Nothing is written before this check, so the request's transaction has nothing to keep.
            abort(response()->json([
                'code' => 'renewal_not_paid',
                'message' => 'Only a paid, running module is renewed. Convert a trial with activate, and resume a paused module first.',
            ], 422));
        }

        $now = now();
        $previousEnd = $sub->current_period_end !== null ? Carbon::parse($sub->current_period_end) : null;
        $late = $previousEnd === null || ! $previousEnd->greaterThan($now);
        $from = $late ? $now->copy() : $previousEnd->copy();
        $interval = (string) $sub->billing_interval;
        $newEnd = $this->nextPeriodEnd($from, $interval);

        $update = ['current_period_end' => $newEnd->toIso8601String(), 'updated_at' => $now];
        if ($late || $sub->current_period_start === null) {
            $update['current_period_start'] = $from->toIso8601String();
        }
        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $id = (string) Str::uuid();
        DB::table('module_subscription_renewals')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'subscription_id' => $sub->id,
            'module' => $module,
            'reference' => $reference,
            'billing_interval' => $interval,
            'previous_period_end' => $previousEnd?->toIso8601String(),
            'period_start' => $from->toIso8601String(),
            'period_end' => $newEnd->toIso8601String(),
            'renewed_by' => $actorId,
        ]);

        $this->recompute($academyId);

        return [
            'subscription' => $this->current($academyId, $module),
            'renewal' => DB::table('module_subscription_renewals')->where('id', $id)->first(),
            'replayed' => false,
        ];
    }

    /**
     * Pause the module's subscription (scoped suspension, M-BILL-2): only this module's capabilities
     * drop. The client is fully SUSPENDED only when no ACTIVE module remains.
     *
     * A pause is the plan's lifecycle (unpaid, not renewed), not a decision to close the client, so the
     * suspension it causes is a LAPSE (AcademySuspension). `paused_at` keeps the first moment it
     * stopped: pausing an already-paused module does not restart the learners' window.
     */
    public function pause(string $academyId, string $module): ?object
    {
        $this->assertModule($module);
        $sub = $this->current($academyId, $module);
        if ($sub === null) {
            return null;
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'status' => 'PAUSED',
            'paused_at' => $sub->status === 'PAUSED' && ($sub->paused_at ?? null) !== null
                ? $sub->paused_at
                : now()->toIso8601String(),
            'updated_at' => now(),
        ]);

        $this->suspendIfNothingActive($academyId, AcademySuspension::REASON_ALL_PAUSED, AcademySuspension::LAPSED);
        $this->syncLegacy($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Remove the module from the client: the live sub becomes ENDED history (M-SUB-2). Removing a
     * client's last module is a Super Admin's decision, so the suspension it causes is ADMIN.
     */
    public function end(string $academyId, string $module): void
    {
        $this->assertModule($module);
        $sub = $this->current($academyId, $module);
        if ($sub === null) {
            return;
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'status' => 'ENDED',
            'canceled_at' => now(),
            'updated_at' => now(),
        ]);

        $this->suspendIfNothingActive($academyId, AcademySuspension::REASON_ALL_ENDED, AcademySuspension::ADMIN);
        $this->syncLegacy($academyId);
    }

    /** Adjust interval / activation / period dates on the module's sub (Super Admin correction). */
    public function setFields(string $academyId, string $module, array $fields): object
    {
        $this->assertModule($module);
        $sub = $this->ensure($academyId, $module);

        $allowed = array_intersect_key($fields, array_flip([
            'billing_interval', 'activated_at', 'current_period_start', 'current_period_end',
        ]));
        if ($allowed !== []) {
            DB::table('module_subscriptions')->where('id', $sub->id)->update($allowed + ['updated_at' => now()]);
        }

        $this->recompute($academyId);

        return $this->current($academyId, $module);
    }

    /**
     * Replace a module sub's per-academy limit override (`overrides.limits`) — the module-agnostic
     * form of what videoAccess() does for VIDEO, used by the LMS oversight page to raise or lower a
     * single client's course/learner/storage caps without minting a bespoke plan for them.
     *
     * Passing an empty/null map CLEARS the override, so the client falls back to its module plan's
     * caps. Deliberately operates on the EXISTING sub only (no ensure()): a plan-less sub conjured
     * here would read as a live module the client never bought — enabling the module is the client
     * page's job.
     *
     * @param  array<string,int>|null  $limits
     */
    public function setLimitOverrides(string $academyId, string $module, ?array $limits): ?object
    {
        $this->assertModule($module);
        $sub = $this->container($academyId, $module);
        if ($sub === null) {
            return null;
        }

        $ov = $this->decodeOverrides($sub->overrides);
        if ($limits !== null && $limits !== []) {
            $ov['limits'] = $limits;
        } else {
            unset($ov['limits']);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'overrides' => $ov === [] ? null : json_encode($ov),
            'updated_at' => now(),
        ]);

        $this->recompute($academyId);

        return $this->container($academyId, $module);
    }

    /**
     * Set (or clear) the caps that hold only while the module is a TRIAL (`overrides.trialLimits`,
     * read by Entitlement::resolveFromModules). Apart from {@see setLimitOverrides()}: those are the
     * office's caps for the client and stay when it pays; these belong to the trial and go with it.
     *
     * @param  array<string,int>  $limits
     */
    public function setTrialLimits(string $academyId, string $module, array $limits): ?object
    {
        $this->assertModule($module);
        $sub = $this->container($academyId, $module);
        if ($sub === null) {
            return null;
        }

        $limits = array_intersect_key(
            array_map('intval', $limits),
            array_flip(FeatureCatalog::limitKeysOfModule($module)),
        );

        $ov = $this->decodeOverrides($sub->overrides);
        if ($limits !== []) {
            $ov['trialLimits'] = $limits;
        } else {
            unset($ov['trialLimits']);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'overrides' => $ov === [] ? null : json_encode($ov),
            'updated_at' => now(),
        ]);

        $this->recompute($academyId);

        return $this->container($academyId, $module);
    }

    /**
     * Stop, or resume, new sales on this client's course site (`overrides.salesPaused`, the time it was
     * stopped). Nothing else about the module changes: it stays paid and live, and the learners keep what
     * they own. {@see SiteStanding::forVisitors()} is the only reader. Null when the client has no live
     * course platform.
     */
    public function setSalesPaused(string $academyId, bool $paused): ?object
    {
        $sub = $this->container($academyId, 'LMS');
        if ($sub === null) {
            return null;
        }

        $ov = $this->decodeOverrides($sub->overrides);
        if ($paused) {
            $ov['salesPaused'] ??= now()->toIso8601String();
        } else {
            unset($ov['salesPaused']);
        }

        DB::table('module_subscriptions')->where('id', $sub->id)->update([
            'overrides' => $ov === [] ? null : json_encode($ov),
            'updated_at' => now(),
        ]);

        return $this->container($academyId, 'LMS');
    }

    /** When the office stopped new sales on this client's course site; null while it sells. */
    public function salesPausedAt(string $academyId): ?string
    {
        $sub = $this->container($academyId, 'LMS');
        $at = $sub === null ? null : ($this->decodeOverrides($sub->overrides)['salesPaused'] ?? null);

        return is_string($at) ? $at : null;
    }

    /**
     * The live subscription that REPRESENTS a module for this client — the dedicated `$module` row
     * when one exists, else the live row whose PLAN belongs to that module.
     *
     * The second case is not an edge case: the academy-creation flow provisions a single-module
     * client as ONE `MANAGEMENT` row carrying that module's plan (an LMS client has no `LMS` row at
     * all). `current()` answers "is there a row named X", which is the right question for the
     * billing lifecycle; this answers "which row governs module X", which is the right question for
     * reading or overriding that module's settings.
     *
     * Resolution order matches `app.admin_lms_stats` / `app.admin_lms_academy`, so the API and the
     * cross-tenant readers can never disagree about which row governs.
     */
    public function container(string $academyId, string $module): ?object
    {
        $this->assertModule($module);

        return $this->current($academyId, $module)
            ?? DB::table('module_subscriptions as ms')
                ->join('plans as p', 'p.id', '=', 'ms.plan_id')
                ->where('ms.academy_id', $academyId)
                ->where('ms.status', '<>', 'ENDED')
                ->where('p.module', $module)
                ->orderByDesc('ms.created_at')
                ->first(['ms.*']);
    }

    /**
     * The legacy "set the academy's plan" semantics, module-first: the plan's own module decides the
     * client's PRIMARY sub (VIDEO for the MEET plan, else MANAGEMENT), carrying the previous
     * primary's lifecycle across a module switch (PRO↔MEET) exactly as the Phase-2b reconcile did.
     * Bundled WhatsApp follows the plan: a plan granting `whatsapp.automation` keeps a WA_BUNDLED
     * sub alive; losing it ends the WHATSAPP sub only when it sits on WA_BUNDLED (a paid standalone
     * WhatsApp sub survives management plan changes).
     */
    public function setPrimaryPlan(string $academyId, ?string $planId): void
    {
        $plan = $planId !== null
            ? DB::table('plans')->where('id', $planId)->first(['id', 'module', 'features'])
            : null;
        $newModule = ($plan->module ?? 'MANAGEMENT') === 'VIDEO' ? 'VIDEO' : 'MANAGEMENT';
        if (($plan->module ?? 'MANAGEMENT') === 'WHATSAPP') {
            throw ValidationException::withMessages(['plan_id' => ['A WhatsApp plan cannot be the primary plan.']]);
        }

        $oldPrimaryModule = $this->primaryModule($academyId);
        $oldPrimary = $this->current($academyId, $oldPrimaryModule);

        if ($oldPrimaryModule === $newModule || $oldPrimary === null) {
            // Same primary module (or nothing to carry): just re-point the plan.
            $sub = $this->ensure($academyId, $newModule);
            DB::table('module_subscriptions')->where('id', $sub->id)->update([
                'plan_id' => $plan->id ?? null,
                'updated_at' => now(),
            ]);
        } else {
            // Primary module switches (e.g. PRO → MEET): the new primary CARRIES the old lifecycle.
            $target = $this->ensure($academyId, $newModule);
            DB::table('module_subscriptions')->where('id', $target->id)->update([
                'plan_id' => $plan->id ?? null,
                'status' => $oldPrimary->status,
                'is_trial' => $oldPrimary->is_trial,
                'trial_start' => $oldPrimary->trial_start,
                'trial_end' => $oldPrimary->trial_end,
                'activated_at' => $oldPrimary->activated_at,
                'current_period_start' => $oldPrimary->current_period_start,
                'current_period_end' => $oldPrimary->current_period_end,
                'billing_interval' => $oldPrimary->billing_interval,
                'updated_at' => now(),
            ]);

            // The old primary ends — unless it is a VIDEO override container that must survive
            // (a MEET→BASIC switch keeps a video grant only when overrides say so).
            if ($oldPrimaryModule === 'VIDEO' && $this->hasOverrides($oldPrimary)) {
                DB::table('module_subscriptions')->where('id', $oldPrimary->id)->update([
                    'plan_id' => null,
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('module_subscriptions')->where('id', $oldPrimary->id)->update([
                    'status' => 'ENDED',
                    'canceled_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        // Bundled WhatsApp follows the plan's capabilities (D6).
        $bundlesWhatsapp = in_array('whatsapp.automation', $this->capabilitiesOf($plan->features ?? null), true);
        $waBundledId = DB::table('plans')->where('code', 'WA_BUNDLED')->value('id');
        $wa = $this->current($academyId, 'WHATSAPP');
        if ($bundlesWhatsapp && $wa === null && $waBundledId !== null) {
            $sub = $this->ensure($academyId, 'WHATSAPP');
            DB::table('module_subscriptions')->where('id', $sub->id)->update([
                'plan_id' => $waBundledId,
                'updated_at' => now(),
            ]);
        } elseif (! $bundlesWhatsapp && $wa !== null && (string) $wa->plan_id === (string) $waBundledId) {
            DB::table('module_subscriptions')->where('id', $wa->id)->update([
                'status' => 'ENDED',
                'canceled_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $this->recompute($academyId);
    }

    /**
     * The video-oversight access verbs (enable / trial / extend_trial / disable / follow_plan /
     * set_tier), written module-first: the trial clock lives on the VIDEO sub's own trial columns
     * (the legacy `overrides.trialEnd` is cleared on first touch so old backfilled rows migrate to
     * the one clock), force-on/off + tier + limit overrides live in the sub's `overrides` jsonb.
     * A non-primary VIDEO sub left with no plan, no override and no trial is ended — same collapse
     * rule as the Phase-2b reconcile.
     */
    public function videoAccess(
        string $academyId,
        string $action,
        ?int $trialDays = null,
        bool $tierProvided = false,
        ?string $tierPlanId = null,
        bool $overridesProvided = false,
        ?array $limits = null,
    ): ?object {
        $sub = $this->current($academyId, 'VIDEO') ?? $this->ensure($academyId, 'VIDEO');
        $ov = $this->decodeOverrides($sub->overrides);
        $update = ['updated_at' => now()];
        $now = now();

        switch ($action) {
            case 'enable': // permanent grant
                $ov['access'] = 'ENABLED';
                unset($ov['trialEnd']);
                $update += ['status' => 'ACTIVE', 'is_trial' => false, 'trial_start' => null, 'trial_end' => null,
                    'activated_at' => $sub->activated_at ?? $now];
                break;
            case 'trial':
                $ov['access'] = 'ENABLED';
                unset($ov['trialEnd']);
                $update += ['status' => 'ACTIVE', 'is_trial' => true, 'trial_start' => $now,
                    'trial_end' => $now->copy()->addDays((int) $trialDays)];
                break;
            case 'extend_trial':
                $current = $sub->trial_end ?? $ov['trialEnd'] ?? null;
                $base = ($current !== null && now()->lt($current)) ? Carbon::parse($current) : now();
                $ov['access'] = 'ENABLED';
                unset($ov['trialEnd']);
                $update += ['status' => 'ACTIVE', 'is_trial' => true, 'trial_start' => $sub->trial_start ?? $now,
                    'trial_end' => $base->copy()->addDays((int) $trialDays)];
                break;
            case 'disable':
                $ov['access'] = 'DISABLED';
                unset($ov['trialEnd']);
                $update += ['is_trial' => false, 'trial_start' => null, 'trial_end' => null];
                break;
            case 'follow_plan':
                unset($ov['access'], $ov['trialEnd']);
                $update += ['is_trial' => false, 'trial_start' => null, 'trial_end' => null];
                break;
            case 'set_tier':
                break; // only the tier below changes
        }

        if ($tierProvided) {
            if ($tierPlanId !== null) {
                $ov['tierPlanId'] = $tierPlanId;
            } else {
                unset($ov['tierPlanId']);
            }
        }
        if ($overridesProvided) {
            if ($limits !== null && $limits !== []) {
                $ov['limits'] = $limits;
            } else {
                unset($ov['limits']);
            }
        }

        // Collapse an empty non-primary container (nothing left to carry).
        $isPrimary = $this->primaryModule($academyId) === 'VIDEO';
        $isTrial = (bool) ($update['is_trial'] ?? $sub->is_trial);
        if (! $isPrimary && $ov === [] && $sub->plan_id === null && ! $isTrial) {
            $this->end($academyId, 'VIDEO');

            return null;
        }

        $update['overrides'] = $ov === [] ? null : json_encode($ov);
        DB::table('module_subscriptions')->where('id', $sub->id)->update($update);

        $this->recompute($academyId);

        return $this->current($academyId, 'VIDEO');
    }

    /**
     * Expire every lapsed module trial for the client (daily job): each lapsed trial's sub goes
     * PAUSED (scoped, M-BILL-2); the client is SUSPENDED only when NO active module remains (and
     * config('billing.trial_expiry_suspends') allows). Idempotent.
     *
     * @return array{expired: list<string>, suspended: bool}
     */
    public function expireTrialsFor(string $academyId): array
    {
        $now = now();
        $expired = [];

        foreach ($this->all($academyId) as $sub) {
            if ($sub->status !== 'ACTIVE' || ! $sub->is_trial || $sub->trial_end === null) {
                continue;
            }
            if (Carbon::parse($sub->trial_end)->isFuture()) {
                continue;
            }

            DB::table('module_subscriptions')->where('id', $sub->id)->update([
                'status' => 'PAUSED',
                // It stopped when the trial ended, not when this sweep noticed.
                'paused_at' => DB::raw('trial_end'),
                'updated_at' => $now,
            ]);
            $expired[] = (string) $sub->module;
        }

        $suspended = false;
        if ($expired !== [] && (bool) config('billing.trial_expiry_suspends', true)) {
            $suspended = $this->suspendIfNothingActive($academyId, AcademySuspension::REASON_TRIAL_EXPIRED, AcademySuspension::LAPSED);
        }
        if ($expired !== []) {
            $this->syncLegacy($academyId);
        }

        return ['expired' => $expired, 'suspended' => $suspended];
    }

    // ── pricing + legacy mirror ──────────────────────────────────────────────

    /**
     * Recompute every live sub's snapshot cost (its plan's price + the add-ons attributed to its
     * module in the sub's currency), then refresh the legacy mirror. Add-on attribution: an add-on
     * unlocking a video/whatsapp key prices onto that module's sub when one exists, else onto the
     * primary sub — so the client-wide sum always equals the legacy plan+add-ons total.
     */
    public function recompute(string $academyId): void
    {
        $subs = $this->all($academyId);
        if ($subs->isEmpty()) {
            $this->syncLegacy($academyId);

            return;
        }

        $academyCurrency = (string) (DB::table('academies')->where('id', $academyId)->value('default_currency') ?? 'EGP');
        $primaryModule = $this->primaryModule($academyId);

        $addOns = DB::table('academy_addons as aa')
            ->join('add_ons as ao', 'ao.id', '=', 'aa.add_on_id')
            ->where('aa.academy_id', $academyId)
            ->where('aa.is_active', true)
            ->get(['ao.feature_key', 'ao.price_minor', 'ao.currency']);

        $liveModules = $subs->pluck('module')->all();

        foreach ($subs as $sub) {
            // The base price IS the row's own (§5) — recompute only re-derives add-ons + total, so
            // repricing a client can never be undone by the next lifecycle write.
            $currency = (string) ($sub->currency ?? $academyCurrency);
            $base = (int) $sub->base_price_minor;

            $addons = 0;
            foreach ($addOns as $addOn) {
                $target = self::ADDON_MODULE[(string) $addOn->feature_key] ?? 'MANAGEMENT';
                if (! in_array($target, $liveModules, true)) {
                    $target = $primaryModule; // no sub for that module — price it on the primary
                }
                if ($target === $sub->module && (string) $addOn->currency === $currency) {
                    $addons += (int) $addOn->price_minor;
                }
            }

            DB::table('module_subscriptions')->where('id', $sub->id)->update([
                'base_price_minor' => $base,
                'addons_price_minor' => $addons,
                'total_cost_minor' => $base + $addons,
                'currency' => $currency,
                'updated_at' => now(),
            ]);
        }

        $this->syncLegacy($academyId);
    }

    /**
     * Write-through mirror (legacy reads only; removed in R5): re-derive `academies.plan_id`, the
     * `academies.video_*` columns and the live `academy_subscriptions` row from the module subs —
     * the exact inverse of the Phase-1 backfill fold, so resolveLegacy(), the current admin pages
     * and /my-subscription keep telling the same story the module engine wrote.
     */
    public function syncLegacy(string $academyId): void
    {
        $subs = $this->all($academyId)->keyBy('module');

        // Never mirror for an academy the engine has never touched (no module rows at all, live or
        // ended) — nulling plan_id / pausing its legacy sub would wreck a legacy-only academy.
        if ($subs->isEmpty() && DB::table('module_subscriptions')->where('academy_id', $academyId)->doesntExist()) {
            return;
        }
        $mgmt = $subs['MANAGEMENT'] ?? null;
        $video = $subs['VIDEO'] ?? null;
        $primary = $mgmt ?? $video ?? $subs->first();

        // academies.plan_id + video_* mirror.
        $ov = $video !== null ? $this->decodeOverrides($video->overrides) : [];
        $videoTrialEnd = null;
        if ($video !== null) {
            $videoTrialEnd = ($video->is_trial && $video->trial_end !== null)
                ? $video->trial_end
                : ($ov['trialEnd'] ?? null);
        }

        DB::table('academies')->where('id', $academyId)->update([
            'plan_id' => $primary->plan_id ?? null,
            'video_access' => $ov['access'] ?? null,
            'video_trial_ends_at' => $videoTrialEnd,
            'video_plan_id' => $ov['tierPlanId'] ?? (($video !== null && $video !== $primary) ? $video->plan_id : null),
            'video_overrides' => isset($ov['limits']) && $ov['limits'] !== []
                ? json_encode(['limits' => $ov['limits']])
                : null,
            'updated_at' => now(),
        ]);

        // academy_subscriptions mirror: the primary lifecycle + the client-wide consolidated total.
        $legacy = DB::table('academy_subscriptions')
            ->where('academy_id', $academyId)
            ->where('status', '<>', 'ENDED')
            ->orderByDesc('created_at')
            ->first();

        if ($primary === null) {
            if ($legacy !== null) {
                DB::table('academy_subscriptions')->where('id', $legacy->id)
                    ->update(['status' => 'PAUSED', 'updated_at' => now()]);
            }

            return;
        }

        $currency = (string) $primary->currency;
        $total = (int) $subs->where('currency', $currency)->sum('total_cost_minor');
        $mirror = [
            'plan_id' => $primary->plan_id,
            'status' => $primary->status,
            'is_trial' => (bool) $primary->is_trial,
            'trial_start' => $primary->trial_start,
            'trial_end' => $primary->trial_end,
            'activated_at' => $primary->activated_at,
            'current_period_start' => $primary->current_period_start,
            'current_period_end' => $primary->current_period_end,
            'billing_interval' => $primary->billing_interval,
            'base_price_minor' => (int) $primary->base_price_minor,
            'addons_price_minor' => $total - (int) $primary->base_price_minor,
            'total_cost_minor' => $total,
            'currency' => $currency,
            'updated_at' => now(),
        ];

        if ($legacy !== null) {
            DB::table('academy_subscriptions')->where('id', $legacy->id)->update($mirror);
        } else {
            DB::table('academy_subscriptions')->insert($mirror + [
                'id' => (string) Str::uuid(),
                'academy_id' => $academyId,
                'created_at' => now(),
            ]);
        }
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** The live sub for a module, created plan-less/non-trial when missing. */
    public function ensure(string $academyId, string $module): object
    {
        $this->assertModule($module);
        $existing = $this->current($academyId, $module);
        if ($existing !== null) {
            return $existing;
        }

        // An academy the module engine has never touched (pre-backfill / test-inserted) must be
        // derived from its legacy single-plan state FIRST — creating a bare plan-less sub here
        // would flip the entitlement resolver onto the module path with no plan and silently wipe
        // the academy's capabilities. Same lazy-backfill idea as AcademyBilling::ensureSubscription.
        // Only when there IS legacy state to preserve, though: a fresh lightweight client (e.g. a
        // WhatsApp-only external client, M-CLI-2 — no plan, no legacy subscription) must get ONLY
        // the requested module, not a manufactured plan-less MANAGEMENT sub.
        if ($this->all($academyId)->isEmpty() && $this->hasLegacyBillingState($academyId)) {
            ModuleSubscriptionBackfill::runForAcademy($academyId);
            $existing = $this->current($academyId, $module);
            if ($existing !== null) {
                return $existing;
            }
        }

        $currency = (string) (DB::table('academies')->where('id', $academyId)->value('default_currency') ?? 'EGP');
        $id = (string) Str::uuid();
        DB::table('module_subscriptions')->insert([
            'id' => $id,
            'academy_id' => $academyId,
            'module' => $module,
            'status' => 'ACTIVE',
            'is_trial' => false,
            'billing_interval' => (string) config('billing.default_interval', 'MONTHLY'),
            'base_price_minor' => 0,
            'addons_price_minor' => 0,
            'total_cost_minor' => 0,
            'currency' => $currency,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return DB::table('module_subscriptions')->where('id', $id)->first();
    }

    /**
     * Restore a client's access after an upward lifecycle action (enable / trial / activate): the
     * academy status becomes the derived label — TRIAL when every ACTIVE module is a trial, else
     * ACTIVE — and any suspension clears, matching the legacy extendTrial/activate behaviour.
     */
    private function restoreAccess(string $academyId): void
    {
        $active = $this->sustaining($academyId);
        if ($active->isEmpty()) {
            return;
        }

        $label = $active->every(fn (object $s): bool => (bool) $s->is_trial) ? 'TRIAL' : 'ACTIVE';

        DB::table('academies')->where('id', $academyId)->update(['status' => $label] + AcademySuspension::LIFTED + [
            'updated_at' => now(),
        ]);
    }

    /**
     * The active subs that keep this client open. Any of them does, except for a course platform:
     * its WhatsApp only carries the site's messages, so on its own it neither keeps a lapsed site
     * selling nor brings one back.
     *
     * @return Collection<int, object>
     */
    private function sustaining(string $academyId): Collection
    {
        $active = $this->all($academyId)->where('status', 'ACTIVE');

        return $this->clientType($academyId) === 'LMS' ? $active->where('module', 'LMS') : $active;
    }

    /**
     * Suspend the client when NO active module remains (scoped suspension's outer edge), recording
     * whether that is the plan's lifecycle or a person's decision (AcademySuspension).
     */
    private function suspendIfNothingActive(string $academyId, string $reason, string $kind): bool
    {
        if ($this->sustaining($academyId)->isNotEmpty()) {
            return false;
        }

        DB::table('academies')->where('id', $academyId)->update(AcademySuspension::columns($academyId, $kind, $reason));

        return true;
    }

    /** Does this academy carry pre-module billing state (a plan, a video grant, or a legacy sub)? */
    private function hasLegacyBillingState(string $academyId): bool
    {
        $academy = DB::table('academies')->where('id', $academyId)
            ->first(['plan_id', 'video_access', 'video_plan_id', 'video_overrides']);
        if ($academy !== null
            && ($academy->plan_id !== null || $academy->video_access !== null
                || $academy->video_plan_id !== null || $academy->video_overrides !== null)) {
            return true;
        }

        return DB::table('academy_subscriptions')
            ->where('academy_id', $academyId)
            ->where('status', '<>', 'ENDED')
            ->exists();
    }

    private function periodEnd(Carbon $start, string $interval): Carbon
    {
        return $interval === 'YEARLY' ? $start->copy()->addYear() : $start->copy()->addMonth();
    }

    /** A paid module still inside its period — activating it again must leave that period alone. */
    private function inRunningPaidPeriod(object $sub, Carbon $now): bool
    {
        return $sub->status === 'ACTIVE'
            && ! (bool) $sub->is_trial
            && $sub->current_period_end !== null
            && Carbon::parse($sub->current_period_end)->greaterThan($now);
    }

    /**
     * One interval after $from, never spilling into the month after (31 January + a month is the end
     * of February, not 3 March), so a run of renewals does not drift off the client's day.
     */
    private function nextPeriodEnd(Carbon $from, string $interval): Carbon
    {
        return $interval === 'YEARLY' ? $from->copy()->addYearsNoOverflow(1) : $from->copy()->addMonthsNoOverflow(1);
    }

    /** The renewal already recorded under this reference for the client's module, or null. */
    private function renewalByReference(string $academyId, string $module, string $reference): ?object
    {
        return DB::table('module_subscription_renewals')
            ->where('academy_id', $academyId)
            ->where('module', $module)
            ->where('reference', $reference)
            ->first();
    }

    private function assertModule(string $module): void
    {
        if (! in_array($module, self::MODULES, true)) {
            throw ValidationException::withMessages(['module' => ["Unknown module: {$module}."]]);
        }
    }

    /** A sub's plan must belong to the sub's module (01-DATA-MODEL §6, app-layer constraint). */
    private function assertPlanBelongs(string $planId, string $module): void
    {
        $planModule = DB::table('plans')->where('id', $planId)->value('module');
        if ($planModule === null) {
            throw ValidationException::withMessages(['plan_id' => ['Plan not found.']]);
        }
        if ((string) $planModule !== $module) {
            throw ValidationException::withMessages([
                'plan_id' => ["Plan belongs to the {$planModule} module, not {$module}."],
            ]);
        }
    }

    private function hasOverrides(object $sub): bool
    {
        return $this->decodeOverrides($sub->overrides) !== [];
    }

    /** @return array<string,mixed> */
    private function decodeOverrides(mixed $raw): array
    {
        $decoded = is_string($raw) ? json_decode($raw, true) : (is_array($raw) ? $raw : null);

        return is_array($decoded) ? $decoded : [];
    }

    /** @return list<string> */
    private function capabilitiesOf(mixed $features): array
    {
        $decoded = is_string($features) ? json_decode($features, true) : (is_array($features) ? $features : null);

        return is_array($decoded) && isset($decoded['capabilities']) && is_array($decoded['capabilities'])
            ? array_map('strval', $decoded['capabilities'])
            : [];
    }
}
