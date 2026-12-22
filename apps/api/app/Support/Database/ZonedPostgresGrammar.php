<?php

declare(strict_types=1);

namespace App\Support\Database;

use Illuminate\Database\Query\Grammars\PostgresGrammar;

/**
 * Sends every date to PostgreSQL with its offset: `2026-12-22 10:00:00+00:00`.
 *
 * Laravel's own format has none, so PostgreSQL reads the digits in the SESSION's time zone. The app
 * runs in UTC and the session does not (Cairo on a developer's machine, +01 on the live server), so
 * `created_at => now()` landed two hours early on one and one hour early on the other, beside columns
 * filled by the database's own `now()` that were right.
 *
 * With the offset a `timestamptz` holds the instant that was meant whatever the session is. A plain
 * `timestamp`, a `date` and a `time` ignore an offset, so nothing changes for them. What PostgreSQL
 * returns carries an offset already; reading was never the trouble.
 */
final class ZonedPostgresGrammar extends PostgresGrammar
{
    public function getDateFormat(): string
    {
        return 'Y-m-d H:i:sP';
    }
}
