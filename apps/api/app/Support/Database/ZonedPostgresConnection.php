<?php

declare(strict_types=1);

namespace App\Support\Database;

use Illuminate\Database\PostgresConnection;

/** The `pgsql` connection, with dates that say which zone they are in ({@see ZonedPostgresGrammar}). */
final class ZonedPostgresConnection extends PostgresConnection
{
    protected function getDefaultQueryGrammar(): ZonedPostgresGrammar
    {
        ($grammar = new ZonedPostgresGrammar)->setConnection($this);

        return $this->withTablePrefix($grammar);
    }
}
