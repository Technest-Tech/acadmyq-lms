<?php

declare(strict_types=1);

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Jobs\RollSessionWindowJob;
use App\Services\ClientPurge;
use App\Services\ClientTrash;
use App\Services\FinanceLedger;
use App\Services\ModuleBilling;
use App\Services\PlatformAccounts;
use App\Services\ProfileSwitch;
use App\Services\SessionGenerator;
use App\Support\AcademyProfile;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\FeatureCatalog;
use App\Support\Tenancy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * R1 (docs/superadmin-modules/04-CLIENT-FIRST-REDESIGN) — the client-first Super Admin surface:
 * the cross-tenant client directory (module chips per client) and the per-module subscription
 * lifecycle. These endpoints are THE one writer for module on/off / plan / trial / activate /
 * pause ("one writer per fact"); the legacy /admin/academies/* endpoints stay as aliases through
 * the transition and now write through the same ModuleBilling engine.
 *
 * Reads are gated by `academy.read` (roster) and writes by `academy_billing.manage`, matching the
 * existing academy/subscription surfaces. Every write runs inside the target academy's tenant
 * context and is audited.
 */
final class ClientController extends Controller
{
    public function __construct(private readonly ModuleBilling $modules) {}

    /**
     * GET /admin/clients — every client with its per-module subscription summary. A deleted client
     * ({@see ClientTrash}) is left out; `?deleted=1` lists only those, each with when it was deleted
     * and by whom.
     */
    public function index(Request $request, FinanceLedger $ledger): JsonResponse
    {
        Gate::authorize('academy.read');

        $data = json_decode(DB::selectOne('select app.admin_client_directory() as d')->d, true);
        $deleted = ClientTrash::deleted();
        $onlyDeleted = $request->boolean('deleted');

        // What each client owes us and when it next pays comes from the accounts book — the one
        // money book (FinanceLedger) — never from the module periods.
        $accounts = Gate::allows('platform.manage') ? $ledger->summariesByAcademy() : [];
        // Quran academy or learning centre: the panel's scope selector splits the clients by it.
        $types = DB::table('academies as a')
            ->leftJoin('academy_types as t', 't.id', '=', 'a.academy_type_id')
            ->pluck('t.code', 'a.id');
        $clients = [];
        foreach ($data['clients'] ?? [] as $client) {
            $trashed = $deleted[(string) $client['id']] ?? null;
            if (($trashed !== null) !== $onlyDeleted) {
                continue;
            }
            $client['profile'] = AcademyProfile::fromTypeCode($types[(string) $client['id']] ?? null);
            $client['account'] = $accounts[(string) $client['id']] ?? null;
            $clients[] = $trashed === null ? $client : array_merge($client, $trashed);
        }
        if ($onlyDeleted) {
            // The most recently deleted first: that is the one somebody is looking for.
            usort($clients, fn (array $a, array $b): int => strcmp((string) $b['deleted_at'], (string) $a['deleted_at']));
        }
        $data['clients'] = $clients;
        $data['deleted_count'] = count($deleted);

        return response()->json($data);
    }

    /**
     * POST /admin/clients — provision a WHATSAPP-ONLY external client (R4, M-CLI-2): a lightweight
     * academies row with NO owner login (nobody can ever sign in) and a WHATSAPP module
     * subscription. The admin connects it by QR from the client page and serves it over the
     * external API; a lapsed subscription blocks sends via the entitlement gate. Full clients
     * (with a management login) keep using the wizard's POST /admin/academies flow.
     */
    public function store(Request $request): JsonResponse
    {
        Gate::authorize('academy.create');
        Gate::authorize('academy_billing.manage');

        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'mode' => ['required', Rule::in(['trial', 'active'])],
            'trial_days' => ['nullable', 'integer', 'min:1', 'max:3650'],
            'price_minor' => ['nullable', 'integer', 'min:0'],
            'billing_interval' => ['sometimes', Rule::in(['MONTHLY', 'YEARLY'])],
            'default_currency' => ['sometimes', 'string', 'size:3'],
            'timezone' => ['sometimes', 'string', 'max:64'],
        ]);
        $ctx = app(AuthContext::class);

        // The client identity still needs an academy type (NOT NULL); external clients take the
        // dedicated EXTERNAL type when seeded, else the first catalog entry — they never render
        // report fields, so the template is irrelevant.
        $typeId = DB::table('academy_types')->where('code', 'EXTERNAL')->value('id')
            ?? DB::table('academy_types')->orderBy('created_at')->value('id');
        if ($typeId === null) {
            abort(422, 'No academy types exist yet — create one first.');
        }

        $clientId = (string) Str::uuid();
        $this->inAcademyContext($clientId, function () use ($clientId, $data, $typeId, $ctx) {
            DB::table('academies')->insert([
                'id' => $clientId,
                'name' => $data['name'],
                'academy_type_id' => $typeId,
                'client_type' => 'WHATSAPP',
                'status' => 'ACTIVE',
                'plan_id' => null,
                'default_currency' => strtoupper((string) ($data['default_currency'] ?? 'EGP')),
                'timezone' => $data['timezone'] ?? 'Africa/Cairo',
                'invoice_grouping' => 'PER_GUARDIAN',
                'billing_day' => 1,
            ]);

            Audit::log('client.whatsapp_only_created', 'academy', $clientId, $clientId, $ctx->userId, 'SUPER_ADMIN', after: [
                'name' => $data['name'],
                'client_type' => 'WHATSAPP',
                'mode' => $data['mode'],
            ]);

            $sub = $this->modules->enable(
                $clientId,
                'WHATSAPP',
                trial: $data['mode'] === 'trial',
                trialDays: isset($data['trial_days']) ? (int) $data['trial_days'] : null,
                priceMinor: isset($data['price_minor']) ? (int) $data['price_minor'] : null,
                currency: $data['default_currency'] ?? null,
                interval: $data['billing_interval'] ?? null,
            );

            Audit::log('module_subscription.enabled', 'module_subscription', $sub->id, $clientId, $ctx->userId, 'SUPER_ADMIN', after: [
                'module' => 'WHATSAPP',
                'mode' => $data['mode'],
                'price_minor' => $sub->base_price_minor,
                'external' => true,
            ]);
        });

        return response()->json(['clientId' => $clientId], 201);
    }

    /** GET /admin/clients/{id} — one client: academy facts + owner/size summary + module subscriptions + add-ons. */
    public function show(string $id, FinanceLedger $ledger): JsonResponse
    {
        Gate::authorize('academy.read');
        $this->assertAcademyExists($id);
        $account = Gate::allows('platform.manage') ? ($ledger->summariesByAcademy([$id])[$id] ?? null) : null;

        $payload = $this->inAcademyContext($id, function () use ($id, $account) {
            $academy = DB::table('academies')->where('id', $id)->first([
                'id', 'name', 'client_type', 'status', 'suspended_at', 'suspended_reason', 'plan_id',
                'default_currency', 'timezone', 'invoice_grouping', 'billing_day',
                'brand_display_name', 'brand_logo_url', 'subdomain', 'created_at', 'deleted_at', 'deleted_by',
            ]);
            // Who deleted it, for the banner a deleted client's page opens with.
            $academy->deleted_by_name = $academy->deleted_by === null
                ? null
                : DB::table('users')->where('id', $academy->deleted_by)->value('full_name');
            unset($academy->deleted_by);
            $academy->deleted_at = $academy->deleted_at === null ? null : Carbon::parse($academy->deleted_at)->toIso8601String();

            // The profile header + overview read these at a glance (who owns it, how big it is)
            // without a second round-trip; same sources as app.admin_client_directory().
            $owner = DB::table('users as u')
                ->join('user_roles as ur', 'ur.user_id', '=', 'u.id')
                ->where('ur.academy_id', $id)
                ->where('ur.role', 'ACADEMY_OWNER')
                ->orderBy('u.created_at')
                ->first(['u.id', 'u.full_name', 'u.email', 'u.phone', 'u.is_active']);

            // Is the client actually using the system? The same signals the hub reads
            // (app.admin_client_directory): the last sign-in and the lessons recorded this month in
            // the academy's own timezone. (What it owes us is `account`, from the book.)
            // The month boundary is computed by Postgres, never bound from Carbon (a naive
            // timestamp into timestamptz lands hours off).
            $timezone = (string) ($academy->timezone ?? 'UTC');

            return [
                'client' => $academy,
                // QURAN or CENTRE: what kind of school this is, shown on the client's header.
                'profile' => AcademyProfile::forAcademy($id),
                'summary' => [
                    'owner' => $owner === null ? null : [
                        'id' => $owner->id,
                        'full_name' => $owner->full_name,
                        'email' => $owner->email,
                        'phone' => $owner->phone,
                        'is_active' => (bool) $owner->is_active,
                    ],
                    'student_count' => DB::table('students')->where('academy_id', $id)->whereNull('deleted_at')->count(),
                    'teacher_count' => DB::table('teachers')->where('academy_id', $id)->whereNull('deleted_at')->count(),
                    'usage' => [
                        'last_login_at' => DB::table('audit_log')
                            ->where('academy_id', $id)
                            ->where('action', 'auth.login')
                            ->max('created_at'),
                        'lessons_this_month' => DB::table('sessions')
                            ->where('academy_id', $id)
                            ->whereNull('hidden_at')
                            ->whereIn('status', ['ATTENDED', 'ABSENT_EXCUSED', 'ABSENT_UNEXCUSED'])
                            ->whereRaw("scheduled_at_utc >= (date_trunc('month', now() at time zone ?) at time zone ?)", [$timezone, $timezone])
                            ->count(),
                    ],
                ],
                // The client's account in the book: agreement, next due, what is late (null until
                // an agreement is set, or for a caller without platform.manage).
                'account' => $account,
                'catalog' => $this->featureCatalogFor((string) ($academy->client_type ?? 'MANAGEMENT')),
                'modules' => $this->moduleRows($id),
                'addOns' => DB::table('academy_addons as aa')
                    ->join('add_ons as ao', 'ao.id', '=', 'aa.add_on_id')
                    ->where('aa.academy_id', $id)
                    ->where('aa.is_active', true)
                    ->orderBy('ao.name')
                    ->get(['ao.code', 'ao.name', 'ao.feature_key', 'ao.price_minor', 'ao.currency']),
            ];
        });

        return response()->json($payload);
    }

    /**
     * POST /admin/clients/{id}/modules/{module}/subscription — enable the module: attach a plan
     * and start either a trial (days default from Settings) or an immediately-active paid period.
     */
    public function enableModule(Request $request, string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'mode' => ['required', Rule::in(['trial', 'active'])],
            'trial_days' => ['nullable', 'integer', 'min:1', 'max:3650'],
            'price_minor' => ['nullable', 'integer', 'min:0'],
            'currency' => ['sometimes', 'string', 'size:3'],
            'billing_interval' => ['sometimes', Rule::in(['MONTHLY', 'YEARLY'])],
        ]);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $data, $ctx) {
            $sub = $this->modules->enable(
                $id,
                $module,
                trial: $data['mode'] === 'trial',
                trialDays: isset($data['trial_days']) ? (int) $data['trial_days'] : null,
                priceMinor: isset($data['price_minor']) ? (int) $data['price_minor'] : null,
                currency: $data['currency'] ?? null,
                interval: $data['billing_interval'] ?? null,
            );

            Audit::log('module_subscription.enabled', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN', after: [
                'module' => $module,
                'mode' => $data['mode'],
                'price_minor' => $sub->base_price_minor,
                'currency' => $sub->currency,
                'trial_end' => $sub->trial_end,
            ]);

            return $sub;
        });

        return response()->json(['subscription' => $sub], 201);
    }

    /**
     * PUT /admin/clients/{id}/modules/{module}/subscription — what this client pays for this module
     * (05 §5: price, currency and interval live on the client's own row) plus the period dates.
     */
    public function updateModule(Request $request, string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'price_minor' => ['sometimes', 'integer', 'min:0'],
            'currency' => ['sometimes', 'string', 'size:3'],
            'billing_interval' => ['sometimes', Rule::in(['MONTHLY', 'YEARLY'])],
            'activated_at' => ['sometimes', 'nullable', 'date'],
            'current_period_start' => ['sometimes', 'nullable', 'date'],
            'current_period_end' => ['sometimes', 'nullable', 'date'],
        ]);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $data, $ctx) {
            $before = $this->modules->current($id, $module);

            $priced = array_intersect_key($data, array_flip(['price_minor', 'currency', 'billing_interval']));
            if ($priced !== []) {
                $this->modules->setPricing(
                    $id,
                    $module,
                    priceMinor: isset($data['price_minor']) ? (int) $data['price_minor'] : null,
                    currency: $data['currency'] ?? null,
                    interval: $data['billing_interval'] ?? null,
                );
            }

            $fields = array_intersect_key($data, array_flip([
                'billing_interval', 'activated_at', 'current_period_start', 'current_period_end',
            ]));
            $sub = $fields !== []
                ? $this->modules->setFields($id, $module, $fields)
                : $this->modules->current($id, $module);

            if ($sub === null) {
                abort(404, 'That module is not enabled for this client.');
            }

            Audit::log('module_subscription.updated', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN',
                after: ['module' => $module] + $data,
                before: [
                    'price_minor' => $before->base_price_minor ?? null,
                    'currency' => $before->currency ?? null,
                    'billing_interval' => $before->billing_interval ?? null,
                ]);

            return $sub;
        });

        return response()->json(['subscription' => $sub]);
    }

    /**
     * PUT /admin/clients/{id}/profile — move the client onto the other type (Quran academy ↔ centre),
     * with its preset ({@see ProfileSwitch}). `dry_run` answers what would change and whether the
     * move is blocked, and changes nothing; the panel shows that before the admin confirms.
     */
    public function updateProfile(Request $request, string $id, ProfileSwitch $switch): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'profile' => ['required', 'string', Rule::in(AcademyProfile::ALL)],
            'dry_run' => ['sometimes', 'boolean'],
        ]);
        $ctx = app(AuthContext::class);

        $plan = $this->inAcademyContext($id, fn () => $request->boolean('dry_run')
            ? $switch->preview($id, $data['profile'])
            : $switch->apply($id, $data['profile'], $ctx->userId));

        return response()->json($plan);
    }

    /**
     * PUT /admin/clients/{id}/modules/{module}/features — the per-client feature switches (05 §4).
     * `disabled` is the exception list: everything the module owns stays granted except these keys.
     * `limits` is the optional cap map for that module (an absent key means unlimited).
     */
    public function updateModuleFeatures(Request $request, string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'disabled' => ['sometimes', 'array'],
            'disabled.*' => ['string', Rule::in(FeatureCatalog::capabilitiesOfModule($module))],
            // The opt-in features that are ON (FeatureCatalog::OPT_IN_CAPABILITIES).
            'enabled' => ['sometimes', 'array'],
            'enabled.*' => ['string', Rule::in(array_values(array_intersect(FeatureCatalog::capabilitiesOfModule($module), FeatureCatalog::OPT_IN_CAPABILITIES)))],
            'limits' => ['sometimes', 'nullable', 'array'],
        ]);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $data, $request, $ctx) {
            $sub = $this->modules->current($id, $module);
            if ($sub === null) {
                abort(404, 'That module is not enabled for this client.');
            }

            $wasByHand = in_array(SessionGenerator::MANUAL_CAPABILITY, (array) (json_decode((string) ($sub->overrides ?? ''), true)['enabled'] ?? []), true);

            if (array_key_exists('disabled', $data) || array_key_exists('enabled', $data)) {
                $current = (array) (json_decode((string) ($sub->overrides ?? ''), true)['disabled'] ?? []);
                $sub = $this->modules->setDisabledFeatures(
                    $id,
                    $module,
                    array_values($data['disabled'] ?? $current),
                    array_key_exists('enabled', $data) ? array_values($data['enabled']) : null,
                ) ?? $sub;
            }

            if ($request->has('limits')) {
                $sub = $this->modules->setLimitOverrides($id, $module, $this->cleanLimits($module, $data['limits'] ?? [])) ?? $sub;
            }

            Audit::log('module_subscription.features', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN', after: [
                'module' => $module,
                'disabled' => $data['disabled'] ?? null,
                'enabled' => $data['enabled'] ?? null,
                'limits' => $data['limits'] ?? null,
            ]);

            // "Lessons by hand" switched on or off: roll the client's lessons now, not at tonight's
            // run — on, the planned lessons not yet started go; off, the timetables fill in again.
            $isByHand = in_array(SessionGenerator::MANUAL_CAPABILITY, (array) (json_decode((string) ($sub->overrides ?? ''), true)['enabled'] ?? []), true);
            if ($isByHand !== $wasByHand) {
                DB::afterCommit(fn () => RollSessionWindowJob::dispatch(null, null, $id));
            }

            return $sub;
        });

        return response()->json(['subscription' => $sub]);
    }

    /** POST /admin/clients/{id}/modules/{module}/subscription/trial — start/extend the trial. */
    public function extendTrial(Request $request, string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);

        $data = $request->validate(['days' => ['required', 'integer', 'min:1', 'max:3650']]);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $data, $ctx) {
            $before = $this->modules->current($id, $module);
            $sub = $this->modules->extendTrial($id, $module, (int) $data['days']);

            Audit::log('module_subscription.trial_extended', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN',
                after: ['module' => $module, 'trial_end' => $sub->trial_end, 'days' => (int) $data['days']],
                before: ['trial_end' => $before->trial_end ?? null]);

            return $sub;
        });

        return response()->json(['subscription' => $sub]);
    }

    /** POST /admin/clients/{id}/modules/{module}/subscription/activate — trial/paused → paid. */
    public function activateModule(string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $ctx) {
            $sub = $this->modules->activate($id, $module);
            Audit::log('module_subscription.activated', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN',
                after: ['module' => $module, 'activated_at' => $sub->activated_at, 'current_period_end' => $sub->current_period_end]);

            return $sub;
        });

        return response()->json(['subscription' => $sub]);
    }

    /**
     * POST /admin/clients/{id}/modules/{module}/subscription/renew — the client paid for one more
     * period ({@see ModuleBilling::renew()}). `reference` names what it answers: the payment in the
     * book, or the key the screen made once for the click. The same reference again answers 200 with
     * the same renewal (`replayed: true`) and extends nothing. A payment recorded in the client's
     * account does NOT renew by itself: the office decides, here.
     */
    public function renewModule(Request $request, string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);

        $data = $request->validate([
            'reference' => ['required', 'string', 'min:1', 'max:120'],
        ]);
        $ctx = app(AuthContext::class);

        $result = $this->inAcademyContext($id, function () use ($id, $module, $data, $ctx) {
            $result = $this->modules->renew($id, $module, (string) $data['reference'], $ctx->userId);
            if ($result === null) {
                abort(404, 'That module is not enabled for this client.');
            }
            if (! $result['replayed']) {
                $renewal = $result['renewal'];
                Audit::log('module_subscription.renewed', 'module_subscription', (string) $renewal->subscription_id, $id, $ctx->userId, 'SUPER_ADMIN',
                    after: [
                        'module' => $module,
                        'reference' => $renewal->reference,
                        'billing_interval' => $renewal->billing_interval,
                        'current_period_end' => $renewal->period_end,
                    ],
                    before: ['current_period_end' => $renewal->previous_period_end]);
            }

            return $result;
        });

        return response()->json($result);
    }

    /** POST /admin/clients/{id}/modules/{module}/subscription/pause — scoped suspension (M-BILL-2). */
    public function pauseModule(string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);
        $ctx = app(AuthContext::class);

        $sub = $this->inAcademyContext($id, function () use ($id, $module, $ctx) {
            $sub = $this->modules->pause($id, $module);
            if ($sub === null) {
                abort(404, 'No live subscription for this module.');
            }
            Audit::log('module_subscription.paused', 'module_subscription', $sub->id, $id, $ctx->userId, 'SUPER_ADMIN',
                after: ['module' => $module]);

            return $sub;
        });

        return response()->json(['subscription' => $sub]);
    }

    /** POST /admin/clients/{id}/modules/{module}/subscription/end — remove the module (history). */
    public function endModule(string $id, string $module): JsonResponse
    {
        Gate::authorize('academy_billing.manage');
        $module = $this->normalizeModule($module);
        $this->assertAcademyExists($id);
        $ctx = app(AuthContext::class);

        $this->inAcademyContext($id, function () use ($id, $module, $ctx) {
            $before = $this->modules->current($id, $module);
            if ($before === null) {
                abort(404, 'No live subscription for this module.');
            }
            $this->modules->end($id, $module);
            Audit::log('module_subscription.ended', 'module_subscription', $before->id, $id, $ctx->userId, 'SUPER_ADMIN',
                after: ['module' => $module], before: ['plan_id' => $before->plan_id, 'status' => $before->status]);
        });

        return response()->json(['ok' => true]);
    }

    /**
     * POST /admin/clients/{id}/trash — delete the client in a way that can be undone
     * ({@see ClientTrash}): it leaves the lists, nobody at the client signs in, nothing runs for it,
     * and every row stays. This is the delete the client page offers; the permanent wipe below is
     * offered only on a client that is already here.
     */
    public function trash(Request $request, string $id, ClientTrash $trash): JsonResponse
    {
        Gate::authorize('academy.delete');
        $this->assertAcademyExists($id);
        if (ClientTrash::isDeleted($id)) {
            abort(409, 'This client is already deleted.');
        }

        // Why, when it was said: kept in the client's activity log, which stays with its rows.
        $data = $request->validate(['reason' => ['nullable', 'string', 'max:500']]);
        $trash->delete($id, app(AuthContext::class), $data['reason'] ?? null);

        // Don't leave the deleting admin "inside" a client that is closed.
        if ($request->hasSession() && $request->session()->get('entered_academy_id') === $id) {
            $request->session()->forget('entered_academy_id');
        }

        return response()->json(['ok' => true]);
    }

    /** POST /admin/clients/{id}/restore — bring a deleted client back, on the status it had. */
    public function restore(string $id, ClientTrash $trash): JsonResponse
    {
        Gate::authorize('academy.delete');
        $this->assertAcademyExists($id);
        if (! ClientTrash::isDeleted($id)) {
            abort(409, 'This client is not deleted.');
        }

        return response()->json(['ok' => true, 'status' => $trash->restore($id, app(AuthContext::class))]);
    }

    /**
     * DELETE /admin/clients/{id} — wipe the client and everything it owns, permanently (see
     * {@see ClientPurge}). There is no undo, so the request must carry the client's name exactly as
     * stored (`confirm_name`), checked here rather than trusted to the dialog. The record of who
     * deleted what survives as a platform-level audit entry (academy_id null), since the client's
     * own audit history goes with it.
     */
    public function destroy(Request $request, string $id, ClientPurge $purge, PlatformAccounts $accounts): JsonResponse
    {
        Gate::authorize('academy.delete');
        $this->assertAcademyExists($id);

        $data = $request->validate(['confirm_name' => ['required', 'string', 'max:255']]);
        $ctx = app(AuthContext::class);

        $academy = DB::table('academies')->where('id', $id)->first(['name', 'client_type', 'status', 'subdomain', 'created_at']);
        if (trim((string) $data['confirm_name']) !== trim((string) $academy->name)) {
            throw ValidationException::withMessages([
                'confirm_name' => ['Type the client name exactly as shown to delete it.'],
            ]);
        }

        // The wipe unlinks the client's account from the book (the account and its money stay, as
        // history). Lines held while it was deleted can never be restored now: they are cancelled.
        $accounts->cancelDeleted($id);

        $counts = $purge->purge($id, $ctx);

        Audit::log('client.deleted', 'academy', $id, null, $ctx->userId, 'SUPER_ADMIN', before: [
            'name' => $academy->name,
            'client_type' => $academy->client_type,
            'status' => $academy->status,
            'subdomain' => $academy->subdomain,
            'created_at' => $academy->created_at,
            'rows' => $counts,
        ]);

        // Don't leave the deleting admin "inside" a client that no longer exists.
        if ($request->hasSession() && $request->session()->get('entered_academy_id') === $id) {
            $request->session()->forget('entered_academy_id');
        }

        return response()->json(['ok' => true, 'deleted' => $counts]);
    }

    // ── internals ────────────────────────────────────────────────────────────

    /** The client's live module subs joined to their plans (read inside the academy context). */
    private function moduleRows(string $id): mixed
    {
        return DB::table('module_subscriptions as ms')
            ->leftJoin('plans as p', 'p.id', '=', 'ms.plan_id')
            ->where('ms.academy_id', $id)
            ->where('ms.status', '<>', 'ENDED')
            ->orderBy('ms.module')
            ->get([
                'ms.id', 'ms.module', 'ms.status', 'ms.is_trial', 'ms.trial_start', 'ms.trial_end',
                'ms.activated_at', 'ms.current_period_start', 'ms.current_period_end',
                'ms.billing_interval', 'ms.base_price_minor', 'ms.addons_price_minor',
                'ms.total_cost_minor', 'ms.currency', 'ms.overrides', 'ms.plan_id',
                'p.code as plan_code', 'p.name as plan_name',
            ]);
    }

    /**
     * What this client's type may hold and, per module, the features and caps a Super Admin can
     * switch — the profile page renders its toggles straight off this, so the panel can never offer
     * a key the resolver doesn't honour.
     *
     * @return array{clientType: string, allowedModules: list<string>, modules: array<string, array{capabilities: array<string,string>, limits: array<string,string>, opt_in: list<string>}>}
     */
    private function featureCatalogFor(string $clientType): array
    {
        $modules = [];
        foreach (FeatureCatalog::CLIENT_TYPE_MODULES[$clientType] ?? [] as $module) {
            $capabilities = [];
            foreach (FeatureCatalog::capabilitiesOfModule($module) as $key) {
                // Lesson reminders need students and teachers, which a WhatsApp-only client does not have.
                if ($key === 'whatsapp.group_reminders' && $clientType !== 'MANAGEMENT') {
                    continue;
                }
                $capabilities[$key] = FeatureCatalog::CAPABILITIES[$key] ?? $key;
            }

            $limits = [];
            foreach (FeatureCatalog::limitKeysOfModule($module) as $key) {
                $limits[$key] = FeatureCatalog::LIMITS[$key] ?? FeatureCatalog::FLAGS[$key] ?? $key;
            }

            // Opt-in features (FeatureCatalog::OPT_IN_CAPABILITIES) are stored in `overrides.enabled`
            // rather than `overrides.disabled`, so the switches need to know which ones they are.
            $optIn = array_values(array_intersect(array_keys($capabilities), FeatureCatalog::OPT_IN_CAPABILITIES));

            $modules[$module] = ['capabilities' => $capabilities, 'limits' => $limits, 'opt_in' => $optIn];
        }

        return [
            'clientType' => $clientType,
            'allowedModules' => FeatureCatalog::CLIENT_TYPE_MODULES[$clientType] ?? [],
            'modules' => $modules,
        ];
    }

    /**
     * Keep only the caps that belong to $module and drop the blanks — an empty map CLEARS the
     * override, which is how a client goes back to uncapped.
     *
     * @param  array<string,mixed>  $limits
     * @return array<string,int>
     */
    private function cleanLimits(string $module, array $limits): array
    {
        $clean = [];
        foreach (FeatureCatalog::limitKeysOfModule($module) as $key) {
            if (! array_key_exists($key, $limits) || $limits[$key] === null || $limits[$key] === '') {
                continue;
            }
            $value = $limits[$key];
            $clean[$key] = is_bool($value) ? (int) $value : (int) $value;
        }

        return $clean;
    }

    /** Route segment → module code; unknown segments 404 (the route is enum-like, not user data). */
    private function normalizeModule(string $module): string
    {
        $module = strtoupper($module);
        if (! in_array($module, ModuleBilling::MODULES, true)) {
            abort(404, 'Unknown module.');
        }

        return $module;
    }

    private function assertAcademyExists(string $id): void
    {
        if (DB::table('academies')->where('id', $id)->doesntExist()) {
            abort(404, 'Academy not found.');
        }
    }

    /** Run $fn in the target academy's context as SUPER_ADMIN (mirrors AcademyController). */
    private function inAcademyContext(string $academyId, callable $fn): mixed
    {
        $ctx = app(AuthContext::class);
        $target = new AuthContext(
            userId: $ctx->userId,
            academyId: $academyId,
            role: 'SUPER_ADMIN',
            permissions: $ctx->permissions,
        );

        return Tenancy::withContext($target, $fn);
    }
}
