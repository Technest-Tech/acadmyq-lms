<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * The one place that turns an academy's `subdomain` handle into the URL of its public course site
 * (docs/lms/02). Both the client's own LMS dashboard and the Super Admin oversight page render this
 * link, and they must never disagree about it — hence a single helper rather than the string
 * concatenation each was doing.
 *
 * Two shapes, decided by whether a root domain is configured (and, on a real origin, by whether the
 * course site owns the root of that host — see `ownsRoot`):
 *
 *  - CONFIGURED (`LMS_SITE_ROOT_DOMAIN`) ⇒ the real site origin, `{scheme}://{sub}.{root}`. The root
 *    may include a port for local development (`localhost:3000`); the web middleware matches on
 *    hostname alone, so the port only ever affects the link.
 *  - UNSET ⇒ the in-app path `/learn/{sub}`, which serves the same site. Subdomain routing is off
 *    until DNS is configured, so a link to `<sub>.<root>` would simply not resolve — the path always
 *    works, which is what makes the dashboard's "visit your site" link safe in every environment.
 *
 * Callers should surface `configured()` too: a path-shaped URL means "subdomain routing is not set
 * up", and presenting it as though it were a live subdomain is what makes the feature look broken.
 */
final class LmsSite
{
    /**
     * The CANONICAL root domain (possibly with a port), or '' when subdomain routing is off.
     *
     * The setting may list several roots, comma-separated, mirroring the web app's
     * NEXT_PUBLIC_ROOT_DOMAIN: the middleware MATCHES every one of them (a client host can be
     * reachable at more than one address in development), while a link handed to a client has to
     * name exactly one — the first.
     */
    public static function rootDomain(): string
    {
        $roots = array_filter(array_map('trim', explode(',', (string) config('lms.site.root_domain', ''))));

        return (string) (reset($roots) ?: '');
    }

    /**
     * Every configured root, hostname only and lowercased — the set the web middleware MATCHES
     * against (`apps/web/src/middleware.ts`), as opposed to `rootDomain()`, which is the single
     * canonical root links are built from. Ports are stripped: a dev root may carry one
     * (`lvh.me:3000`) and host matching never involves the port.
     *
     * @return list<string>
     */
    public static function roots(): array
    {
        $roots = [];

        foreach (explode(',', (string) config('lms.site.root_domain', '')) as $entry) {
            $host = strtolower(trim((string) (explode(':', trim($entry))[0] ?? '')));
            if ($host !== '') {
                $roots[] = $host;
            }
        }

        return array_values(array_unique($roots));
    }

    /**
     * The client handle a HOST carries, or null when that host is not a client address.
     *
     * The API's own copy of the web middleware's `handleFor` — deliberately the same rules,
     * including the reserved-name set, because it is used to decide which client's door a sign-in
     * came through. Reading that from the host rather than from the request body is the point: a
     * value the browser sets cannot be dropped by whoever is filling in the form.
     */
    public static function handleFromHost(?string $host): ?string
    {
        $host = strtolower(trim((string) $host));
        $host = (string) (explode(':', $host)[0] ?? '');

        if ($host === '') {
            return null;
        }

        foreach (self::roots() as $root) {
            if ($host === $root || ! str_ends_with($host, '.'.$root)) {
                continue;
            }

            $sub = substr($host, 0, strlen($host) - strlen($root) - 1);

            if ($sub === '' || str_contains($sub, '.') || Subdomain::isReserved($sub)) {
                return null;
            }

            return $sub;
        }

        // Not under any platform root — it may still be a client address, just one they own
        // (docs/custom-domains). A custom domain resolves TO the handle rather than spelling it, so
        // everything above this call site carries on unchanged; in particular the branded sign-in
        // stays bound to its client, which is the reason this lookup belongs here and not only in
        // the router. Without it a login on a client's own domain would fall through to the
        // PLATFORM door, where any academy's user signs in.
        return CustomDomain::resolve($host)['subdomain'] ?? null;
    }

    /** Is subdomain routing configured? False ⇒ URLs are in-app paths, not real origins. */
    public static function configured(): bool
    {
        return self::rootDomain() !== '';
    }

    /** `http` locally, `https` in production. */
    public static function scheme(): string
    {
        $scheme = strtolower(trim((string) config('lms.site.scheme', 'https')));

        return $scheme === 'http' ? 'http' : 'https';
    }

    /**
     * Does the course site own the ROOT of this client's host?
     *
     * A client's `<handle>.<root>` serves one of two products, and only one of them can answer at
     * `/`: for a client whose whole product IS the course platform (`lms.only`) that is the course
     * site, and for everyone else it is their management sign-in — their course site, if they have
     * one, sits one path down. The web middleware splits the host on exactly this fact, so the URL
     * this class hands out has to be decided by the same predicate or the two would disagree.
     */
    public static function ownsRoot(string $academyId): bool
    {
        return in_array('lms.only', Entitlement::resolve($academyId)['capabilities'], true);
    }

    /**
     * The site URL for a handle — a real origin when a root domain is configured, else the in-app
     * path. Null when the academy has no handle (site not published).
     *
     * `$ownsRoot` false (a client running the management panel on that host) puts the course site at
     * `/learn/{sub}` under their own origin, because `/` there is their sign-in. Unconfigured roots
     * are unaffected: the in-app path is the same either way.
     */
    public static function url(?string $subdomain, bool $ownsRoot = true, ?string $customOrigin = null): ?string
    {
        // A domain the client bought to BE their course site owns the root of its own host, whatever
        // their plan says about the platform subdomain — so no `/learn/` suffix and no root check.
        if ($customOrigin !== null && $customOrigin !== '') {
            return $customOrigin;
        }

        if ($subdomain === null || $subdomain === '') {
            return null;
        }

        if (! self::configured()) {
            return '/learn/'.$subdomain;
        }

        $origin = self::scheme().'://'.$subdomain.'.'.self::rootDomain();

        return $ownsRoot ? $origin : $origin.'/learn/'.$subdomain;
    }

    /**
     * The public address of ONE course on the site at `$siteUrl` (what {@see url()} returned): the
     * course page is `/c/{slug}` under the site, whichever of its shapes the site has (a real origin,
     * the client's own domain, or the in-app path). Null when the academy has no site address.
     *
     * The one place a course link is built for the trainer: the course list, the editor and the
     * dashboard's "share your course" all carry this value, so the link somebody copies is the one
     * the learner site answers on.
     */
    public static function courseUrl(?string $siteUrl, string $slug): ?string
    {
        if ($siteUrl === null || $siteUrl === '' || $slug === '') {
            return null;
        }

        return rtrim($siteUrl, '/').'/c/'.$slug;
    }

    /** The site URL of an academy, read from its own row: handle, root ownership, own domain. */
    public static function urlFor(string $academyId): ?string
    {
        $subdomain = DB::table('academies')->where('id', $academyId)->value('subdomain');

        return self::url(
            $subdomain !== null ? (string) $subdomain : null,
            self::ownsRoot($academyId),
            CustomDomain::primaryOrigin($academyId, 'LMS'),
        );
    }

    /**
     * The site block both LMS surfaces embed, so the client dashboard and the admin page expose an
     * identical contract.
     *
     * @return array{subdomain: ?string, url: ?string, root_domain: ?string, configured: bool, custom_domain: ?string}
     */
    public static function block(?string $subdomain, bool $ownsRoot = true, ?string $customOrigin = null): array
    {
        return [
            'subdomain' => $subdomain,
            'url' => self::url($subdomain, $ownsRoot, $customOrigin),
            // Named separately from `url` so a surface can say "your own domain" rather than only
            // linking it — the platform address stays valid and is still the support fallback.
            'custom_domain' => $customOrigin,
            'root_domain' => self::configured() ? self::rootDomain() : null,
            'configured' => self::configured(),
        ];
    }
}
