<?php

declare(strict_types=1);

namespace App\Support\Lms;

/**
 * A refusal the learner site can put into its own language (docs/lms/v1 BACKLOG V1-08).
 *
 * Every answer carries a stable `code`. The site translates the code and tells the learner what to
 * do next; the English `message` beside it is for logs and for a client that predates the code, and
 * is not what an Arabic site prints.
 *
 * Call it BEFORE the first write: the request's transaction commits on a refusal.
 */
final class Refusal
{
    /**
     * Refuse the request.
     *
     * @param  array<string,mixed>  $extra  facts the site needs to word the answer (a limit, a number)
     */
    public static function because(string $code, string $message, int $status = 422, array $extra = []): never
    {
        abort(response()->json(['code' => $code, 'message' => $message] + $extra, $status));
    }

    /**
     * Refuse the request over one field. Same shape as a validation error (`errors.<field>`), so a
     * reader of that shape keeps working, with the code beside it.
     *
     * @param  array<string,mixed>  $extra
     */
    public static function field(string $field, string $code, string $message, array $extra = []): never
    {
        self::because($code, $message, 422, ['errors' => [$field => [$message]]] + $extra);
    }
}
