<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * The question bank of a site (docs/lms/v1 V1-11, step 6): questions that belong to no quiz, kept to be
 * used again.
 *
 * A bank question is a `quiz_questions` row with no `quiz_id`, written by the same hand as a quiz's
 * ({@see QuizQuestions::write()}). It reaches a quiz in two ways, and in both the quiz ends up with a
 * copy: the trainer picks it in the quiz editor, which saves it as a new question of that quiz; or a
 * rule draws it onto a paper ({@see QuizDraws}), which keeps it. So changing or putting away a bank
 * question never changes a quiz that is in use.
 *
 * Putting one away archives it: papers and answers may still name it.
 *
 * A category is made by writing its name on a question and is gone when nothing is left in it. Names
 * are one per site whatever their capitals; renaming one to a name that exists joins the two.
 */
final class QuizBank
{
    public const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];

    /** Questions in one answer of {@see list()}. */
    public const PAGE = 50;

    public const NAME_LENGTH = 80;

    /**
     * What a bank question has beside what every question has, its fields named after `$at`.
     *
     * @return array<string, list<mixed>>
     */
    public static function rules(string $at = ''): array
    {
        return [
            $at.'category' => ['sometimes', 'nullable', 'string', 'max:'.self::NAME_LENGTH],
            $at.'difficulty' => ['sometimes', 'nullable', 'in:'.implode(',', self::DIFFICULTIES)],
        ];
    }

    /**
     * One page of the bank, newest first, with what is needed to look through all of it.
     *
     * @param  array{search?: ?string, category?: ?string, difficulty?: ?string, type?: ?string, offset?: int}  $filters  `category` is an id, or "none"
     * @return array{questions: list<array<string,mixed>>, total: int, limit: int, categories: list<array{id: string, name: string, count: int}>, pool: list<array{category_id: ?string, difficulty: ?string, count: int}>}
     */
    public static function list(string $academyId, array $filters = []): array
    {
        $found = self::live($academyId)
            ->when(trim((string) ($filters['search'] ?? '')) !== '', fn (Builder $q) => $q->where('prompt', 'ilike',
                '%'.addcslashes(trim((string) $filters['search']), '%_\\').'%'))
            ->when(($filters['category'] ?? null) === 'none', fn (Builder $q) => $q->whereNull('category_id'))
            ->when(! in_array($filters['category'] ?? null, [null, '', 'none'], true), fn (Builder $q) => $q->where('category_id', $filters['category']))
            ->when(($filters['difficulty'] ?? null) !== null, fn (Builder $q) => $q->where('difficulty', $filters['difficulty']))
            ->when(($filters['type'] ?? null) !== null, fn (Builder $q) => $q->where('type', $filters['type']));

        $total = (clone $found)->count();
        // Added together, they have one moment: their ids keep the order they were written in.
        $page = (clone $found)->orderByDesc('created_at')->orderBy('id')->offset((int) ($filters['offset'] ?? 0))->limit(self::PAGE);
        $categories = self::categories($academyId);
        $names = array_column($categories, 'name', 'id');

        return [
            'questions' => array_map(fn (array $q): array => $q + ['category' => $names[$q['category_id']] ?? null],
                QuizQuestions::forEditor(QuizPaper::read($academyId, $page, ['category_id', 'difficulty']))),
            'total' => $total,
            'limit' => self::PAGE,
            'categories' => $categories,
            'pool' => self::live($academyId)->groupBy('category_id', 'difficulty')
                ->selectRaw('category_id, difficulty, count(*) as n')->get()
                ->map(fn (object $row): array => ['category_id' => $row->category_id, 'difficulty' => $row->difficulty, 'count' => (int) $row->n])
                ->all(),
        ];
    }

    /**
     * The categories that have a question in them, by name.
     *
     * @return list<array{id: string, name: string, count: int}>
     */
    public static function categories(string $academyId): array
    {
        return DB::table('quiz_bank_categories as c')->where('c.academy_id', $academyId)
            ->selectRaw('c.id, c.name, (select count(*) from quiz_questions q where q.category_id = c.id and q.quiz_id is null and q.archived_at is null) as n')
            ->orderByRaw('lower(c.name)')->get()
            ->filter(fn (object $c): bool => (int) $c->n > 0)
            ->map(fn (object $c): array => ['id' => (string) $c->id, 'name' => (string) $c->name, 'count' => (int) $c->n])
            ->values()->all();
    }

    /**
     * Add questions. Call it inside a transaction.
     *
     * @param  array<int,array<string,mixed>>  $questions  validated by {@see QuizQuestions::questionRules()} and {@see rules()}, passed by {@see QuizQuestions::check()}
     * @return list<string> their ids, in the order they came
     */
    public static function add(string $academyId, array $questions): array
    {
        ksort($questions);
        $categories = [];
        $ids = [];
        foreach ($questions as $question) {
            $name = self::name($question['category'] ?? null);
            $key = mb_strtolower((string) $name);
            $categories[$key] ??= self::category($academyId, $name);
            $ids[] = QuizQuestions::write($academyId, $question, [
                'quiz_id' => null, 'category_id' => $categories[$key], 'difficulty' => $question['difficulty'] ?? null,
            ]);
        }

        return $ids;
    }

    /**
     * Change a bank question in its place. Its category and difficulty stay when they are not sent.
     * Call it inside a transaction.
     *
     * @param  array<string,mixed>  $question
     */
    public static function change(string $academyId, string $id, array $question): void
    {
        $columns = [];
        if (array_key_exists('category', $question)) {
            $columns['category_id'] = self::category($academyId, self::name($question['category']));
        }
        if (array_key_exists('difficulty', $question)) {
            $columns['difficulty'] = $question['difficulty'];
        }
        QuizQuestions::write($academyId, $question, $columns, $id);
        self::prune($academyId);
    }

    /** Take a question out of the bank. What was drawn onto a paper stays on it. */
    public static function putAway(string $academyId, string $id): void
    {
        self::live($academyId)->where('id', $id)->update(['archived_at' => now(), 'updated_at' => now()]);
        self::prune($academyId);
    }

    public static function has(string $academyId, string $id): bool
    {
        return self::live($academyId)->where('id', $id)->exists();
    }

    /**
     * Give a category another name. A name that another category has joins this one into it.
     *
     * @return string the id the questions are under now
     */
    public static function rename(string $academyId, string $id, string $name): string
    {
        $name = (string) self::name($name);
        $other = DB::table('quiz_bank_categories')->where('academy_id', $academyId)->where('id', '<>', $id)
            ->whereRaw('lower(name) = lower(?)', [$name])->value('id');
        if ($other === null) {
            DB::table('quiz_bank_categories')->where('academy_id', $academyId)->where('id', $id)->update(['name' => $name]);

            return $id;
        }

        DB::table('quiz_questions')->where('academy_id', $academyId)->where('category_id', $id)->update(['category_id' => $other]);
        // A quiz that drew from both now has two rules for the same questions: they become one.
        foreach (DB::table('quiz_draws')->where('academy_id', $academyId)->where('category_id', $id)->get() as $draw) {
            $same = DB::table('quiz_draws')->where('academy_id', $academyId)->where('quiz_id', $draw->quiz_id)
                ->where('category_id', $other)->whereRaw('difficulty is not distinct from ?', [$draw->difficulty])->first();
            if ($same === null) {
                DB::table('quiz_draws')->where('id', $draw->id)->update(['category_id' => $other]);
            } else {
                DB::table('quiz_draws')->where('id', $same->id)->update(['take' => min(100, (int) $same->take + (int) $draw->take)]);
                DB::table('quiz_draws')->where('id', $draw->id)->delete();
            }
        }
        DB::table('quiz_bank_categories')->where('academy_id', $academyId)->where('id', $id)->delete();

        return (string) $other;
    }

    /** Forget the categories nothing is left in: no question, and no quiz that draws from them. */
    public static function prune(string $academyId): void
    {
        DB::table('quiz_bank_categories as c')->where('c.academy_id', $academyId)
            ->whereRaw('not exists (select 1 from quiz_questions q where q.category_id = c.id and q.quiz_id is null and q.archived_at is null)')
            ->whereRaw('not exists (select 1 from quiz_draws d where d.category_id = c.id)')
            ->delete();
    }

    /**
     * The questions of the bank by their words, to tell what is in it already.
     *
     * @return array<string,true> keyed by {@see key()}
     */
    public static function prompts(string $academyId): array
    {
        return self::live($academyId)->pluck('prompt')->mapWithKeys(fn (string $prompt): array => [self::key($prompt) => true])->all();
    }

    /** What makes two questions the same one: their words, whatever the capitals and the spaces. */
    public static function key(string $prompt): string
    {
        return mb_strtolower(trim((string) preg_replace('/\s+/u', ' ', $prompt)));
    }

    /** A category's name as it is kept: one line, single spaces. Null for none. */
    public static function name(?string $name): ?string
    {
        $name = trim((string) preg_replace('/\s+/u', ' ', (string) $name));

        return $name === '' ? null : mb_substr($name, 0, self::NAME_LENGTH);
    }

    /** The id of the category with this name, made when it is new. Null for no category. */
    public static function category(string $academyId, ?string $name): ?string
    {
        if ($name === null) {
            return null;
        }
        $find = fn (): ?string => DB::table('quiz_bank_categories')->where('academy_id', $academyId)
            ->whereRaw('lower(name) = lower(?)', [$name])->value('id');

        // Two pages may write the same new name at once: the second one finds the first one's.
        DB::table('quiz_bank_categories')->insertOrIgnore(['academy_id' => $academyId, 'name' => $name]);

        return (string) $find();
    }

    private static function live(string $academyId): Builder
    {
        return DB::table('quiz_questions')->where('academy_id', $academyId)->whereNull('quiz_id')->whereNull('archived_at');
    }
}
