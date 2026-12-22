<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuestionGrader;
use App\Services\Lms\Quizzes\QuizFiles;
use App\Support\Lms\StorageSweep;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Questions a person marks, and assignments (docs/lms/v1 V1-11, step 5).
 *
 * `quiz_attempts.grading`: PENDING while a handed-in paper waits for the trainer's marks (its `score`
 * and `passed` are null until then), DONE once they are given, null for a paper that marks itself. The
 * types they mark are {@see QuestionGrader::MANUAL}.
 * `quiz_answer_files`: what a learner uploaded as an answer ({@see QuizFiles}). The file is a
 * `media_assets` row, so it counts in the academy's storage and {@see StorageSweep} finds it in use.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quizzes
              add column kind text not null default 'QUIZ'
                constraint quizzes_kind_chk check (kind in ('QUIZ','ASSIGNMENT'));

            alter table quiz_questions
              drop constraint if exists quiz_questions_type_check,
              add constraint quiz_questions_type_check
                check (type in ('SINGLE','MULTIPLE','TRUE_FALSE','TEXT','NUMBER','MATCH','ORDER','BLANKS','LONG','FILE'));

            alter table quiz_attempts
              add column grading text constraint quiz_attempts_grading_chk check (grading in ('PENDING','DONE')),
              add column graded_at timestamptz,
              add column graded_by uuid references users(id) on delete set null;
            create index quiz_attempts_waiting_idx on quiz_attempts (academy_id, submitted_at) where grading = 'PENDING';

            alter table quiz_answers add column comment text;

            create table quiz_answer_files (
              id             uuid primary key default uuid_generate_v7(),
              academy_id     uuid not null references academies(id) on delete cascade,
              attempt_id     uuid not null references quiz_attempts(id) on delete cascade,
              question_id    uuid not null,
              media_asset_id uuid not null unique references media_assets(id) on delete cascade,
              created_at     timestamptz not null default now()
            );
            create index quiz_answer_files_attempt_idx on quiz_answer_files (attempt_id, question_id);

            alter table quiz_answer_files enable row level security;
            alter table quiz_answer_files force row level security;
            create policy tenant_isolation on quiz_answer_files
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop policy if exists tenant_isolation on quiz_answer_files;
            drop table if exists quiz_answer_files;
            alter table quiz_answers drop column if exists comment;
            alter table quiz_attempts
              drop column if exists graded_by,
              drop column if exists graded_at,
              drop column if exists grading;
            alter table quizzes drop column if exists kind;
            alter table quiz_questions drop constraint if exists quiz_questions_type_check;
            alter table quiz_questions
              add constraint quiz_questions_type_check
                check (type in ('SINGLE','MULTIPLE','TRUE_FALSE','TEXT','NUMBER','MATCH','ORDER','BLANKS')) not valid;
        SQL);
    }
};
