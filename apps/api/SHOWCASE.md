# Interactive management preview

Use a separate deployment with a fresh PostgreSQL database named `academiq_showcase`, its own database role, APP_KEY, file storage, session cookie, cache and queue. Never clone the customer database. Keep outbound network access disabled, omit all provider credentials, and isolate the cookie domain from production. Use synthetic information only.

Set APP_ENV=showcase, APP_DEBUG=false, MAIL_MAILER=array, SESSION_DRIVER=file, SESSION_COOKIE=acadmyq_showcase_session, CACHE_STORE=file and QUEUE_CONNECTION=sync on the demo API. Set FRONTEND_URL and SANCTUM_STATEFUL_DOMAINS for the demo frontend. Follow normal PostgreSQL role setup, run migrations and then `php artisan db:seed --class=ShowcaseCatalogSeeder`. The catalog seeder does not create the standard sample administrator. Rebuild route caches separately for each environment.

Build the demo web app with NEXT_PUBLIC_SHOWCASE_INSTANCE=1 and NEXT_PUBLIC_API_URL pointing to that API. On the public site set only NEXT_PUBLIC_SHOWCASE_URL to the full isolated /explore URL. Without it the site offers a private trial request. The course platform has a separate gallery.

Each launch creates a new management trial and uses the standard web login. Allow time for synchronous provisioning. Smoke test both profiles from /explore, check the sidebar and open a student profile. Verify that POST /api/public/showcase is absent outside the showcase environment. Before exposing the service publicly, enforce capacity limits upstream and schedule disposal of expired demo data. Trial expiry alone does not erase these records.
