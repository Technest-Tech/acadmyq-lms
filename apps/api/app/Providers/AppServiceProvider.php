<?php

declare(strict_types=1);

namespace App\Providers;

use App\Billing\BillingHook;
use App\Payroll\PayoutHook;
use App\Services\Ai\AnthropicClaude;
use App\Services\Ai\Claude;
use App\Services\Invoicing;
use App\Services\Payroll;
use App\Support\CustomDomain;
use App\Support\Database\ZonedPostgresConnection;
use App\Support\JobRuns;
use App\Support\Lms\FfmpegHlsTranscoder;
use App\Support\Lms\HlsTranscoder;
use App\Support\LmsSite;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Connection;
use Illuminate\Http\Request;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        // Dates go to PostgreSQL with their offset, so an instant is stored as the instant that was
        // meant whatever zone the database session is in (see ZonedPostgresGrammar).
        Connection::resolverFor('pgsql', static fn (...$arguments) => new ZonedPostgresConnection(...$arguments));

        // Sprint 7: rebind the billing seam to the real price-snapshotting Invoicing service.
        // The MVP InvoiceBillingHook (zero-amount placeholder) is superseded. The firing
        // conditions and guards in AttendanceService are unchanged; only the money implementation
        // swaps out (AC-7.1–7.7, AC-7.12).
        // Every call to Claude goes through this one door (tests swap a scripted model in).
        $this->app->singleton(Claude::class, AnthropicClaude::class);

        $this->app->bind(BillingHook::class, Invoicing::class);
        $this->app->singleton(Invoicing::class);

        // Sprint 8: bind the payroll seam. The same AttendanceService status-change transaction
        // that fires the billing hook now also fires this payout hook, so one ATTENDED outcome
        // bills the student (Invoicing) and pays the teacher (Payroll), each guarded independently
        // (AC-8.1, AC-8.12).
        $this->app->bind(PayoutHook::class, Payroll::class);
        $this->app->singleton(Payroll::class);

        // LMS phase 3b: the HLS transcode seam. TranscodeMediaJob resolves this; the real ffmpeg
        // impl runs on a host that has the binary, while tests bind a fake (docs/lms/04 — VOD).
        $this->app->bind(HlsTranscoder::class, FfmpegHlsTranscoder::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->bootCustomDomainOrigin();

        // When each background job last FINISHED and last failed, stamped by whoever ran it (the
        // queue worker). "The scheduler queued it" is not "it ran": System health reads these.
        Queue::after(fn (JobProcessed $event) => JobRuns::ok($event->job->resolveName()));
        Queue::failing(fn (JobFailed $event) => JobRuns::failed($event->job->resolveName(), $event->exception->getMessage()));

        // The marketing site's demo form. Six an hour per IP: a prospect fills this in ONCE, so the
        // ceiling is invisible to a real visitor and makes an open, unauthenticated POST endpoint
        // worthless to a spammer. Deliberately per-IP and not per-email — an email address is
        // whatever the sender types, so keying on it would rate-limit nobody.
        RateLimiter::for('demo-requests', fn (Request $request) => Limit::perHour(6)->by((string) $request->ip()));

        // The public site's own-trial form. Its codes are counted where they are sent (EmailProof), so
        // these two only slow a script down: a visitor correcting an address, or sharing the contact
        // form's hour, is never locked out. Named, because every unnamed `throttle:n,1` of a visitor
        // adds to one counter, and the polling of an open page would use up the tries of a code.
        RateLimiter::for('self-trial', fn (Request $request) => Limit::perMinute(20)->by('ask|'.$request->ip()));
        RateLimiter::for('self-trial-code', fn (Request $request) => Limit::perMinute(8)->by('code|'.$request->ip()));

        // Per-key throttle for the external WhatsApp API (docs/whatsapp-api). Keyed by the resolved
        // API-key id (set on the request by AuthenticateWhatsAppApiKey) so one client's volume can't
        // starve another's; falls back to the client IP before the key is resolved.
        RateLimiter::for('wa-api', function (Request $request) {
            $keyId = $request->attributes->get('wa_api_key_id');

            return Limit::perMinute(120)->by(is_string($keyId) ? $keyId : (string) $request->ip());
        });

        /*
        | The per-client subdomain surfaces (docs/lms/02). Every one of these is keyed by
        | HANDLE + IP rather than by IP alone, which fixes two opposite failures of a bare
        | `throttle:N,1`:
        |
        |  - one caller, many tenants. The Next.js server resolves `GET /api/site` and the
        |    storefront documents for EVERY client from one address, so a plain per-IP bucket is
        |    shared by the whole platform: past a few dozen tenants the web app throttles itself,
        |    and the fallbacks are silent and wrong (an unresolved LMS client renders as
        |    MANAGEMENT, i.e. a staff login page where their course site should be). Adding the
        |    handle gives the renderer one budget per tenant.
        |  - one tenant, many callers. Keying on the handle ALONE would let a single visitor spend
        |    a whole client's budget; the IP keeps each visitor in their own bucket.
        |
        | The handle is read straight from the `X-Academy` header because these limiters run
        | before `resolve.academy`. An absent or unknown handle collapses to one bucket per IP,
        | which is the right shape for the 404 it is about to receive.
        */
        $perTenant = static function (Request $request): string {
            $handle = strtolower(trim((string) $request->header('X-Academy', '')));
            // A client on their own domain forwards no handle (docs/custom-domains) — the host is
            // the tenant key there, and without this every custom domain would share one bucket.
            if ($handle === '') {
                $handle = strtolower(trim((string) $request->header('X-Academy-Host', '')));
            }

            return ($handle !== '' ? $handle : '-').'|'.$request->ip();
        };

        // Which product answers on a handle: one cheap read, fetched by the renderer on every
        // uncached page of every tenant host, so the ceiling is generous.
        RateLimiter::for('tenant-site', fn (Request $request) => Limit::perMinute(300)->by($perTenant($request)));

        // The public course site's reads — site document, catalogue, a course, the bookshop. Public
        // and cacheable; a real visitor browsing hard stays far below this.
        RateLimiter::for('learn-read', fn (Request $request) => Limit::perMinute(300)->by($perTenant($request)));

        // Learner credential endpoints (register / login / forgot / reset). docs/lms/02 asks for
        // "per IP + per academy", and this is the limit that actually has to bite: it is the only
        // place on the platform where an anonymous caller can guess a password or mint an account.
        RateLimiter::for('learn-auth', fn (Request $request) => [
            Limit::perMinute(10)->by($perTenant($request)),
            Limit::perHour(60)->by($perTenant($request)),
        ]);

        // Booking-form submissions (docs/lms/13): anonymous writes that land in a person's inbox, so
        // the ceiling is what a real visitor could need (a couple of forms, a correction) and no more.
        RateLimiter::for('learn-booking', fn (Request $request) => [
            Limit::perMinute(5)->by('booking|'.$perTenant($request)),
            Limit::perHour(20)->by('booking|'.$perTenant($request)),
        ]);

        // Counted per signed-in learner, not per address: on a launch day many buyers share one mobile
        // carrier's address, and an account is what trying codes costs.
        RateLimiter::for('learn-coupon', fn (Request $request) => Limit::perMinute(20)
            ->by('coupon|'.$perTenant($request).'|'.sha1((string) $request->bearerToken())));

        // The free preview lesson's playback (docs/lms/14 R4): an anonymous read whose answer is a
        // signed URL to a video file. The page asks once per opened preview, so this is far above
        // one person's browsing — and it is per IP, which on a mobile carrier is many people behind
        // one address, hence a minute window only and no hourly cap that a busy launch day could
        // reach. A script minting URLs in a loop is what it stops.
        RateLimiter::for('learn-preview', fn (Request $request) => Limit::perMinute(60)->by('preview|'.$perTenant($request)));

        // Checking a certificate by its number: nobody checks thirty in a minute by hand, and a script
        // trying numbers is what this stops.
        RateLimiter::for('learn-verify', fn (Request $request) => Limit::perMinute(30)->by('verify|'.$perTenant($request)));
    }

    /**
     * Make a client's OWN domain a first-class origin for this request (docs/custom-domains).
     *
     * Three settings decide whether a browser on `portal.theirschool.com` can hold a session, and
     * all three are configured for `*.acadmyq.com` — a fixed list that cannot name an address the
     * platform learns about from a database row. So they are re-decided per request, here, which is
     * early enough: providers boot before any middleware runs, so the session has not started and
     * CORS has not been negotiated yet.
     *
     *  - `session.domain` → NULL. The configured `.acadmyq.com` does not match this host at all, so
     *    the browser would silently DISCARD the session cookie and sign-in would never complete —
     *    a failure with no error anywhere. A host-only cookie is also the honest scope: a session
     *    on a client's own domain has no business travelling to the platform's.
     *  - `sanctum.stateful` → plus this host, or Sanctum treats the request as a token API call,
     *    never starts a session, and `Auth::attempt` does not persist.
     *  - `cors.allowed_origins` → plus this origin. Same-origin requests need none of it, but the
     *    setup exists to be reachable both ways and a preflight that 403s is a blank screen.
     *
     * Costs one cached lookup on requests whose host is not the platform's, and nothing at all on
     * the platform's own hosts (which is nearly all traffic) or when the feature is off. It also
     * fails OPEN: this runs in front of every request, so a cache or database blip must degrade to
     * "no custom domain" rather than turn the whole app into a 500 from inside a provider.
     */
    private function bootCustomDomainOrigin(): void
    {
        if ($this->app->runningInConsole() || ! CustomDomain::enabled()) {
            return;
        }

        $host = CustomDomain::normalize($this->app->make('request')->getHost());
        if ($host === null) {
            return;
        }

        // A platform host can never be a custom domain, and it is the overwhelming majority of
        // requests — so answer that from the string, before touching the cache.
        foreach (LmsSite::roots() as $root) {
            if ($host === $root || str_ends_with($host, '.'.$root)) {
                return;
            }
        }

        try {
            if (! CustomDomain::isLive($host)) {
                return;
            }
        } catch (\Throwable) {
            return;
        }

        config([
            'session.domain' => null,
            'sanctum.stateful' => array_values(array_unique([...(array) config('sanctum.stateful', []), $host])),
            'cors.allowed_origins' => array_values(array_unique([
                ...(array) config('cors.allowed_origins', []),
                ...CustomDomain::origins(),
            ])),
        ]);
    }
}
