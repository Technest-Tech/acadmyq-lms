<?php

declare(strict_types=1);

namespace App\Services\Ai;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

/**
 * What an academy may spend on Claude, and what it has spent: the model it is on, its monthly cap,
 * and the meter every call is written to. Money is counted in MICROS — millionths of a US dollar —
 * because a question costs a fraction of a cent.
 *
 * A month is the calendar month in UTC, the clock Anthropic bills on.
 *
 * Runs inside the academy's tenant context (RLS scopes `ai_settings` and `ai_usage`).
 */
final class AiBudget
{
    public const MICROS_PER_CENT = 10_000;

    /**
     * The academy's settings, with the platform defaults where none were set.
     *
     * @return array{model: string, cap_cents: int, on_cap: string, is_default: bool}
     */
    public function settings(string $academyId): array
    {
        $row = DB::table('ai_settings')->where('academy_id', $academyId)->first();
        $model = $row !== null && $row->model !== null && self::knows((string) $row->model)
            ? (string) $row->model
            : self::defaultModel();

        return [
            'model' => $model,
            'cap_cents' => $row !== null && $row->monthly_cap_cents !== null ? (int) $row->monthly_cap_cents : (int) config('ai.default_monthly_cap_cents'),
            'on_cap' => $row !== null ? (string) $row->on_cap : 'downgrade',
            'is_default' => $row === null,
        ];
    }

    /** Micros the academy has spent since the month began. */
    public function spentMicros(string $academyId, ?CarbonImmutable $now = null): int
    {
        return (int) DB::table('ai_usage')
            ->where('academy_id', $academyId)
            ->where('created_at', '>=', self::monthStart($now)->format('Y-m-d H:i:sP'))
            ->sum('cost_micros');
    }

    /**
     * Where the academy stands this month and which model answers it now:
     *
     *   ok     — its own model.
     *   saving — past the saving line (config `ai.downgrade_at`) on a dearer model with
     *            `on_cap = downgrade`: the cheapest model answers, so the rest of the month's money lasts.
     *   capped — the cap is spent: nothing is asked until next month (`model` is null).
     *
     * @return array{state: string, model: ?string, own_model: string, spent_micros: int, cap_micros: int, on_cap: string}
     */
    public function standing(string $academyId, ?CarbonImmutable $now = null): array
    {
        $settings = $this->settings($academyId);
        $spent = $this->spentMicros($academyId, $now);
        $cap = $settings['cap_cents'] * self::MICROS_PER_CENT;

        $state = 'ok';
        $model = $settings['model'];
        if ($spent >= $cap) {
            $state = 'capped';
            $model = null;
        } elseif ($settings['on_cap'] === 'downgrade'
            && $model !== self::cheapestModel()
            && $spent >= (int) floor($cap * (float) config('ai.downgrade_at', 0.8))) {
            $state = 'saving';
            $model = self::cheapestModel();
        }

        return [
            'state' => $state,
            'model' => $model,
            'own_model' => $settings['model'],
            'spent_micros' => $spent,
            'cap_micros' => $cap,
            'on_cap' => $settings['on_cap'],
        ];
    }

    /**
     * The model one feature is asked on. A feature may be given a model of its own
     * (config `ai.feature_models`): the work that judges people wants a stronger one than the
     * bulk reading does. Near the cap the saving still wins, and at the cap nothing is asked.
     *
     * @param  array{state: string, model: ?string}  $standing
     */
    public static function modelFor(array $standing, string $feature): ?string
    {
        $own = config("ai.feature_models.{$feature}");

        return $standing['state'] === 'ok' && is_string($own) && self::knows($own) ? $own : $standing['model'];
    }

    /** Write one call to the meter and return what it cost, in micros. */
    public function record(string $academyId, ?string $userId, string $feature, string $model, ClaudeReply $reply): int
    {
        if ($reply->ownerPlan) {
            $model = 'owner-plan-sonnet';
        }
        $cost = $reply->ownerPlan ? 0 : self::cost($model, $reply->inputTokens, $reply->outputTokens, $reply->cacheReadTokens, $reply->cacheWriteTokens, $reply->cacheWriteHourTokens);

        DB::table('ai_usage')->insert([
            'academy_id' => $academyId,
            'user_id' => $userId,
            'feature' => $feature,
            'model' => $model,
            'input_tokens' => $reply->inputTokens,
            'output_tokens' => $reply->outputTokens,
            'cache_read_tokens' => $reply->cacheReadTokens,
            'cache_write_tokens' => $reply->cacheWriteTokens,
            'cost_micros' => $cost,
        ]);

        return $cost;
    }

    /**
     * What a call cost in micros. A price of $X per million tokens is X micros per token. `input`
     * counts only the tokens that were not cached; cached ones are charged at their own share, and
     * `cacheWriteHour` is the part of `cacheWrite` that was stored for an hour. A
     * model missing from the price list is charged at the dearest one, so the cap errs on the
     * safe side.
     */
    public static function cost(string $model, int $input, int $output, int $cacheRead = 0, int $cacheWrite = 0, int $cacheWriteHour = 0): int
    {
        $models = (array) config('ai.models');
        $price = $models[$model] ?? collect($models)->sortByDesc('output')->first();

        $in = (float) $price['input'];
        $out = (float) $price['output'];
        if (isset($price['long_after'], $price['long']) && ($input + $cacheRead + $cacheWrite) > (int) $price['long_after']) {
            $in = (float) $price['long']['input'];
            $out = (float) $price['long']['output'];
        }

        return (int) ceil(
            $input * $in
            + $output * $out
            + $cacheRead * $in * (float) ($price['cache_read'] ?? 1)
            + max(0, $cacheWrite - $cacheWriteHour) * $in * (float) ($price['cache_write'] ?? 1.25)
            + $cacheWriteHour * $in * (float) ($price['cache_write_hour'] ?? 2)
        );
    }

    public static function knows(string $model): bool
    {
        return isset(((array) config('ai.models'))[$model]);
    }

    public static function defaultModel(): string
    {
        $default = (string) config('ai.default_model');

        return self::knows($default) ? $default : self::cheapestModel();
    }

    /** The model with the lowest output price: where a client is moved near its cap. */
    public static function cheapestModel(): string
    {
        return (string) collect((array) config('ai.models'))->sortBy('output')->keys()->first();
    }

    public static function monthStart(?CarbonImmutable $now = null): CarbonImmutable
    {
        return ($now ?? CarbonImmutable::now())->utc()->startOfMonth();
    }
}
