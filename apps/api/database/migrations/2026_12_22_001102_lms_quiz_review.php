<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuizAttempts;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Seeing the right answers, and one more try for one learner (docs/lms/v1 V1-11, step 2).
 *
 * `quizzes.show_answers`: when a learner may see them. Every quiz that exists stays at NEVER, which is
 * how it has worked until now; a quiz made from here on starts at AFTER_DONE.
 *
 * `quiz_extra_attempts`: tries the trainer gave one learner on top of the quiz's limit
 * ({@see QuizAttempts}).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quizzes
              add column show_answers text not null default 'NEVER',
              add constraint quizzes_show_answers_chk check (show_answers in ('NEVER', 'AFTER_ATTEMPT', 'AFTER_DONE'));
            alter table quizzes alter column show_answers set default 'AFTER_DONE';

            alter table quiz_questions add column explanation text;

            create table quiz_extra_attempts (
              id         uuid primary key default uuid_generate_v7(),
              academy_id uuid not null references academies(id) on delete cascade,
              quiz_id    uuid not null references quizzes(id) on delete cascade,
              learner_id uuid not null references learners(id) on delete cascade,
              extra      int not null default 1 check (extra > 0),
              created_at timestamptz not null default now(),
              updated_at timestamptz not null default now(),
              constraint quiz_extra_attempts_once unique (quiz_id, learner_id)
            );

            alter table quiz_extra_attempts enable row level security;
            alter table quiz_extra_attempts force row level security;
            create policy tenant_isolation on quiz_extra_attempts
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop policy if exists tenant_isolation on quiz_extra_attempts;
            drop table if exists quiz_extra_attempts;
            alter table quiz_questions drop column if exists explanation;
            alter table quizzes
              drop constraint if exists quizzes_show_answers_chk,
              drop column if exists show_answers;
        SQL);
    }
};
