# Interactive management preview

Use a separate deployment with a fresh PostgreSQL database named `academiq_showcase`, its own database role, APP_KEY, file storage, session cookie, cache and queue. Never clone the customer database. Keep outbound network access disabled, omit all provider credentials, and isolate the cookie domain from production. Use synthetic information only.

Set APP_ENV=showcase, APP_DEBUG=false, MAIL_MAILER=array, SESSION_DRIVER=file, SESSION_COOKIE=acadmyq_showcase_session, CACHE_STORE=file and QUEUE_CONNECTION=sync on the demo API. Set FRONTEND_URL and SANCTUM_STATEFUL_DOMAINS for the demo frontend. Follow normal PostgreSQL role setup, run migrations and then `php artisan db:seed --class=ShowcaseCatalogSeeder`. The catalog seeder does not create the standard sample administrator. Rebuild route caches separately for each environment.

## Ready-made academies

A visitor is signed in to an academy that was built before they came (`App\Demo\ShowcasePool`). No web request builds one: it takes 10 to 35 seconds.

- `php artisan showcase:keep` builds what is missing and deletes what is finished with. Run it once after setup, then run the scheduler every minute (`php artisan schedule:run` from cron, `php artisan schedule:work` on a laptop). In this environment the scheduler registers that one command and none of the platform's reminders, bills or statements.
- Without the scheduler the stock runs out. The page then waits up to two minutes and offers a walkthrough.
- `SHOWCASE_READY` (3) academies of each kind wait for visitors. `SHOWCASE_FRESH_HOURS` (3) is how old a waiting one may get before it is replaced. `SHOWCASE_KEEP_HOURS` (12) is how long a visitor keeps theirs before it is deleted with everything in it. `SHOWCASE_MAX_LIVE` (60) caps everything alive at once; past it visitors are told the demo is busy.
- A visitor who comes back in the same browser returns to the academy they opened. Nobody is ever given another visitor's.

## Web app

Build the demo web app with NEXT_PUBLIC_SHOWCASE_INSTANCE=1 and NEXT_PUBLIC_API_URL pointing to that API. On the public site set only NEXT_PUBLIC_SHOWCASE_URL to the full isolated /explore URL. Without it the site offers a private trial request. The course platform has a separate gallery.

Smoke test both profiles from /explore, check the sidebar and open a student profile. Verify that /api/public/showcase is absent outside the showcase environment.

If NEXT_PUBLIC_ROOT_DOMAIN is set, the demo's own host must be inside it. Otherwise the page takes the host for a client's custom domain and calls the API on its own origin. On a laptop leave it empty.
