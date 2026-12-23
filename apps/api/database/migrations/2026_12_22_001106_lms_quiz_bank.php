<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuizBank;
use App\Services\Lms\Quizzes\QuizDraws;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A question bank for each site, and questions a quiz takes from it at random (docs/lms/v1 V1-11, step 6).
 *
 * A bank question is a `quiz_questions` row that belongs to no quiz (`quiz_id` null), because
 * `quiz_answers.question_id` points at that table: a question drawn onto a paper is marked, reviewed
 * and counted by the code that already does it, and its files are kept from the storage sweep by the
 * same foreign keys. `category_id` and `difficulty` are read only on those rows ({@see QuizBank}).
 *
 * `quiz_bank_categories`: one name once per site, whatever its capitals.
 *
 * `quiz_draws`: "take this many from that category" ({@see QuizDraws}). A null `category_id` is the
 * questions that have no category, not the whole bank; a null `difficulty` is any.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            create table quiz_bank_categories (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              name        text not null,
              created_at  timestamptz not null default now()
            );
            create unique index quiz_bank_categories_name_unique on quiz_bank_categories (academy_id, lower(name));

            alter table quiz_bank_categories enable row level security;
            alter table quiz_bank_categories force row level security;
            create policy tenant_isolation on quiz_bank_categories
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());

            alter table quiz_questions
              alter column quiz_id drop not null,
              add column category_id uuid references quiz_bank_categories(id) on delete set null,
              add column difficulty text,
              add constraint quiz_questions_difficulty_chk check (difficulty in ('EASY', 'MEDIUM', 'HARD'));
            create index quiz_questions_bank_idx on quiz_questions (academy_id, category_id, difficulty)
              where quiz_id is null and archived_at is null;

            create table quiz_draws (
              id          uuid primary key default uuid_generate_v7(),
              academy_id  uuid not null references academies(id) on delete cascade,
              quiz_id     uuid not null references quizzes(id) on delete cascade,
              category_id uuid references quiz_bank_categories(id) on delete cascade,
              difficulty  text,
              take        int not null,
              position    int not null default 0,
              constraint quiz_draws_difficulty_chk check (difficulty in ('EASY', 'MEDIUM', 'HARD')),
              constraint quiz_draws_take_chk check (take between 1 and 100)
            );
            create index quiz_draws_quiz_idx on quiz_draws (quiz_id, position);
            create index quiz_draws_category_idx on quiz_draws (category_id) where category_id is not null;

            alter table quiz_draws enable row level security;
            alter table quiz_draws force row level security;
            create policy tenant_isolation on quiz_draws
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop policy if exists tenant_isolation on quiz_draws;
            drop table if exists quiz_draws;
        SQL);

        // A question without a quiz cannot be kept by the table as it was. RLS hides them from a plain
        // delete, so each site removes its own.
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
            DB::table('quiz_questions')->whereNull('quiz_id')->delete();
        }
        DB::statement("select set_config('app.current_academy_id', '', true)");

        DB::unprepared(<<<'SQL'
            drop index if exists quiz_questions_bank_idx;
            alter table quiz_questions
              drop constraint if exists quiz_questions_difficulty_chk,
              drop column if exists difficulty,
              drop column if exists category_id,
              alter column quiz_id set not null;
            drop policy if exists tenant_isolation on quiz_bank_categories;
            drop table if exists quiz_bank_categories;
        SQL);
    }
};
