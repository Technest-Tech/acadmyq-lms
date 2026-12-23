<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * Questions a quiz takes from the bank at random: "ten from Grammar", "three hard ones from Grammar"
 * (docs/lms/v1 V1-11, step 6). Each rule is a `quiz_draws` row.
 *
 * They are drawn when a paper is opened ({@see QuizPaper::write()}), so every learner and every attempt
 * gets its own, and the paper keeps them.
 *
 * A rule names ONE category. No category is the questions that have none, not the whole bank: rules
 * then overlap only inside a category, where the ones that name a difficulty are served first and the
 * one that takes any is given what is left. That is what makes {@see expected()} exact. A rule that
 * asks for more than there is takes what there is.
 */
final class QuizDraws
{
    /** Rules on one quiz. */
    private const MOST = 20;

    /** @return array<string, list<mixed>> */
    public static function rules(): array
    {
        return [
            'draws' => ['sometimes', 'array', 'max:'.self::MOST],
            'draws.*.category_id' => ['sometimes', 'nullable', 'uuid'],
            'draws.*.difficulty' => ['sometimes', 'nullable', 'in:'.implode(',', QuizBank::DIFFICULTIES)],
            'draws.*.take' => ['required', 'integer', 'min:1', 'max:100'],
        ];
    }

    /**
     * Refuse a rule on a category that is not this site's, and the same rule twice.
     *
     * @param  array<int,array<string,mixed>>  $draws  validated by {@see rules()}
     */
    public static function check(string $academyId, array $draws): void
    {
        $named = array_filter(array_map(fn (array $d): ?string => self::categoryOf($d), $draws));
        $known = $named === [] ? [] : DB::table('quiz_bank_categories')->where('academy_id', $academyId)
            ->whereIn('id', $named)->pluck('id')->flip()->all();

        $seen = [];
        ksort($draws);
        foreach ($draws as $i => $draw) {
            $category = self::categoryOf($draw);
            if ($category !== null && ! isset($known[$category])) {
                throw ValidationException::withMessages(["draws.{$i}.category_id" => ['That category is not in the question bank.']]);
            }
            $rule = ($category ?? '').'/'.($draw['difficulty'] ?? '');
            if (isset($seen[$rule])) {
                throw ValidationException::withMessages(["draws.{$i}.category_id" => ['Two rules take from the same questions. Make them one.']]);
            }
            $seen[$rule] = true;
        }
    }

    /**
     * Make these the quiz's rules. Call it inside a transaction.
     *
     * @param  array<int,array<string,mixed>>  $draws  passed by {@see check()}
     */
    public static function save(string $academyId, string $quizId, array $draws): void
    {
        ksort($draws);
        DB::table('quiz_draws')->where('academy_id', $academyId)->where('quiz_id', $quizId)->delete();
        DB::table('quiz_draws')->insert(array_map(fn (array $draw, int $place): array => [
            'academy_id' => $academyId,
            'quiz_id' => $quizId,
            'category_id' => self::categoryOf($draw),
            'difficulty' => $draw['difficulty'] ?? null,
            'take' => (int) $draw['take'],
            'position' => $place,
        ], array_values($draws), array_keys(array_values($draws))));
        // A category that was kept only by a rule may now have nothing in it.
        QuizBank::prune($academyId);
    }

    /**
     * The rules as the editor reads them, each with how many questions it could take from today.
     *
     * @return list<array{id: string, category_id: ?string, category: ?string, difficulty: ?string, take: int, available: int}>
     */
    public static function of(string $academyId, string $quizId): array
    {
        $draws = self::rows([$quizId], $academyId);
        if ($draws->isEmpty()) {
            return [];
        }
        $pool = self::open($draws)[$quizId] ?? [];
        $names = DB::table('quiz_bank_categories')->where('academy_id', $academyId)->pluck('name', 'id');

        return $draws->map(fn (object $d): array => [
            'id' => (string) $d->id,
            'category_id' => $d->category_id,
            'category' => $d->category_id === null ? null : (string) ($names[$d->category_id] ?? ''),
            'difficulty' => $d->difficulty,
            'take' => (int) $d->take,
            'available' => $d->difficulty === null
                ? array_sum($pool[(string) $d->category_id] ?? [])
                : ($pool[(string) $d->category_id][$d->difficulty] ?? 0),
        ])->all();
    }

    /**
     * How many questions a paper of each quiz would draw today. Quizzes that draw none are left out.
     *
     * @param  list<string>  $quizIds
     * @return array<string,int>
     */
    public static function expected(array $quizIds): array
    {
        $draws = self::rows($quizIds);
        if ($draws->isEmpty()) {
            return [];
        }
        $open = self::open($draws);

        $expected = [];
        foreach ($draws->groupBy('quiz_id') as $quizId => $rules) {
            $left = $open[(string) $quizId] ?? [];
            $n = 0;
            foreach (self::inTurn($rules) as $rule) {
                $category = (string) $rule->category_id;
                if ($rule->difficulty !== null) {
                    $taken = min((int) $rule->take, $left[$category][$rule->difficulty] ?? 0);
                    $left[$category][$rule->difficulty] = ($left[$category][$rule->difficulty] ?? 0) - $taken;
                } else {
                    // The only rule of its category that takes any, and the last one served.
                    $taken = min((int) $rule->take, array_sum($left[$category] ?? []));
                }
                $n += $taken;
            }
            if ($n > 0) {
                $expected[(string) $quizId] = $n;
            }
        }

        return $expected;
    }

    /**
     * Draw this paper's questions: none twice, none the quiz asks itself, and what there is when a rule
     * asks for more.
     *
     * @return list<array<string,mixed>> as {@see QuizPaper::read()} gives them
     */
    public static function pick(string $academyId, string $quizId): array
    {
        $taken = [];
        foreach (self::inTurn(self::rows([$quizId], $academyId)) as $rule) {
            $ids = self::bank($academyId)
                ->where(fn ($q) => $rule->category_id === null ? $q->whereNull('category_id') : $q->where('category_id', $rule->category_id))
                ->when($rule->difficulty !== null, fn ($q) => $q->where('difficulty', $rule->difficulty))
                ->whereNotIn('id', $taken)
                ->whereRaw(self::freshSql('quiz_questions', '?'), [$quizId])
                ->inRandomOrder()->limit((int) $rule->take)->pluck('id')->all();
            $taken = [...$taken, ...$ids];
        }
        if ($taken === []) {
            return [];
        }

        $questions = array_column(QuizPaper::read($academyId, DB::table('quiz_questions')->whereIn('id', $taken)), null, 'id');

        return array_values(array_map(fn (string $id): array => $questions[$id], $taken));
    }

    /**
     * "This quiz would draw at least one question", as a SQL condition.
     *
     * @param  string  $quizId  the column holding the quiz id in the surrounding query
     */
    public static function readySql(string $quizId): string
    {
        return 'exists (select 1 from quiz_draws ready_d join quiz_questions ready_b'
            .' on ready_b.academy_id = ready_d.academy_id and ready_b.quiz_id is null and ready_b.archived_at is null'
            .' and ready_b.category_id is not distinct from ready_d.category_id'
            .' and (ready_d.difficulty is null or ready_b.difficulty = ready_d.difficulty)'
            .' and '.self::freshSql('ready_b', $quizId)
            ." where ready_d.quiz_id = {$quizId})";
    }

    // ── inside ───────────────────────────────────────────────────────────────

    /** @param array<string,mixed> $draw */
    private static function categoryOf(array $draw): ?string
    {
        return isset($draw['category_id']) ? strtolower((string) $draw['category_id']) : null;
    }

    /**
     * @param  list<string>  $quizIds
     * @return Collection<int, object>
     */
    private static function rows(array $quizIds, ?string $academyId = null): Collection
    {
        return $quizIds === [] ? collect() : DB::table('quiz_draws')
            ->when($academyId !== null, fn ($q) => $q->where('academy_id', $academyId))
            ->whereIn('quiz_id', $quizIds)->orderBy('position')
            ->get(['id', 'academy_id', 'quiz_id', 'category_id', 'difficulty', 'take']);
    }

    /**
     * The rules in the order they are served: the ones that name a difficulty first.
     *
     * @param  Collection<int, object>  $rules
     * @return Collection<int, object>
     */
    private static function inTurn(Collection $rules): Collection
    {
        return $rules->sortBy(fn (object $rule): int => $rule->difficulty === null ? 1 : 0)->values();
    }

    /** The questions that can be drawn. */
    private static function bank(string $academyId): Builder
    {
        return DB::table('quiz_questions')->where('academy_id', $academyId)->whereNull('quiz_id')->whereNull('archived_at');
    }

    /** A question's words as two are compared: whatever the capitals and the spaces ({@see QuizBank::key()}). */
    private static function words(string $at): string
    {
        return "lower(btrim(regexp_replace({$at}.prompt, '\\s+', ' ', 'g')))";
    }

    /**
     * "The quiz does not ask this bank question itself", as a SQL condition. A question picked from the
     * bank is a copy in the quiz: without this a paper could ask it twice.
     *
     * @param  string  $bank  the name the bank question's row goes by in the surrounding query
     * @param  string  $quizId  the column, or the placeholder, holding the quiz id
     */
    private static function freshSql(string $bank, string $quizId): string
    {
        return "not exists (select 1 from quiz_questions own_q where own_q.quiz_id = {$quizId} and own_q.archived_at is null"
            .' and '.self::words('own_q').' = '.self::words($bank).')';
    }

    /**
     * What each quiz may draw, by category and difficulty: the bank, less what the quiz asks itself.
     *
     * @param  Collection<int, object>  $draws
     * @return array<string, array<string, array<string, int>>> by quiz
     */
    private static function open(Collection $draws): array
    {
        $pools = self::pool($draws->pluck('academy_id')->unique()->all());
        $open = [];
        foreach ($draws->unique('quiz_id') as $draw) {
            $open[(string) $draw->quiz_id] = $pools[(string) $draw->academy_id] ?? [];
        }
        $asked = DB::table('quiz_questions as own_q')
            ->join('quiz_questions as bank_q', fn ($join) => $join->on('bank_q.academy_id', '=', 'own_q.academy_id')
                ->whereNull('bank_q.quiz_id')->whereNull('bank_q.archived_at')
                ->whereRaw(self::words('bank_q').' = '.self::words('own_q')))
            ->whereIn('own_q.quiz_id', array_keys($open))->whereNull('own_q.archived_at')
            ->groupBy('own_q.quiz_id', 'bank_q.category_id', 'bank_q.difficulty')
            ->selectRaw('own_q.quiz_id, bank_q.category_id, bank_q.difficulty, count(distinct bank_q.id) as n')->get();
        foreach ($asked as $row) {
            $cell = &$open[(string) $row->quiz_id][(string) $row->category_id][(string) $row->difficulty];
            $cell = max(0, ($cell ?? 0) - (int) $row->n);
            unset($cell);
        }

        return $open;
    }

    /**
     * How many questions can be drawn, by site, category ('' for none) and difficulty ('' for none).
     *
     * @param  list<string>  $academyIds
     * @return array<string, array<string, array<string, int>>>
     */
    private static function pool(array $academyIds): array
    {
        $pool = [];
        $rows = DB::table('quiz_questions')->whereIn('academy_id', $academyIds)->whereNull('quiz_id')->whereNull('archived_at')
            ->groupBy('academy_id', 'category_id', 'difficulty')
            ->selectRaw('academy_id, category_id, difficulty, count(*) as n')->get();
        foreach ($rows as $row) {
            $pool[(string) $row->academy_id][(string) $row->category_id][(string) $row->difficulty] = (int) $row->n;
        }

        return $pool;
    }
}
