<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuizAttempts;
use App\Services\Lms\Quizzes\QuizPaper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * An attempt with a beginning, and the paper it was opened with (docs/lms/v1 V1-11, step 1).
 *
 * `quiz_attempts.paper`: the questions exactly as this learner was given them, right answers and
 * marks included ({@see QuizPaper}). Grading and review read it, never the live quiz, so no later
 * edit changes a mark. Null is an attempt from before papers were kept: only its score is known.
 * One open attempt per learner and quiz is the database's own rule ({@see QuizAttempts}).
 *
 * `archived_at` on a question or an option: taken out of the quiz, kept for the record. A save used
 * to delete every question and write the quiz again, and the answers went with them.
 *
 * `quiz_answers.question_id` now names a question of the attempt's paper, so it is no longer a
 * foreign key. `is_correct` and `points_earned` are the mark each answer got when it was handed in;
 * the answers already here are marked once, below, by the options as they are now.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quiz_questions add column archived_at timestamptz;
            alter table quiz_options   add column archived_at timestamptz;

            alter table quiz_attempts add column paper jsonb;
            create unique index quiz_attempts_one_open on quiz_attempts (learner_id, quiz_id) where submitted_at is null;

            alter table quiz_answers
              drop constraint if exists quiz_answers_question_id_fkey,
              add column is_correct    boolean,
              add column points_earned numeric(8,2);
            create index quiz_answers_question_idx on quiz_answers (question_id);
        SQL);

        // Under RLS a plain update sees no rows: one academy at a time, as itself.
        DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
        foreach (DB::table('academies')->pluck('id')->all() as $academyId) {
            DB::statement("select set_config('app.current_academy_id', ?, true)", [(string) $academyId]);
            // Nothing ever stopped one question being sent twice in one attempt. The first is kept.
            DB::statement('delete from quiz_answers a using quiz_answers b
                where a.attempt_id = b.attempt_id and a.question_id = b.question_id and a.id > b.id');
            DB::statement('update quiz_answers a
                set is_correct = m.is_correct,
                    points_earned = case when m.is_correct then m.points else 0 end
                from (
                  select an.id, q.points,
                    coalesce((
                      select bool_or(o.is_correct)
                         and bool_and(o.is_correct = jsonb_exists(an.selected_option_ids, o.id::text))
                      from quiz_options o where o.question_id = q.id
                    ), false) as is_correct
                  from quiz_answers an join quiz_questions q on q.id = an.question_id
                ) m
                where m.id = a.id');
        }
        DB::statement("select set_config('app.current_academy_id', '', true)");

        DB::unprepared('alter table quiz_answers add constraint quiz_answers_once unique (attempt_id, question_id)');
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quiz_answers
              drop constraint if exists quiz_answers_once,
              drop column if exists points_earned,
              drop column if exists is_correct;
            drop index if exists quiz_answers_question_idx;
            alter table quiz_answers
              add constraint quiz_answers_question_id_fkey
              foreign key (question_id) references quiz_questions(id) on delete cascade not valid;
            drop index if exists quiz_attempts_one_open;
            alter table quiz_attempts  drop column if exists paper;
            alter table quiz_options   drop column if exists archived_at;
            alter table quiz_questions drop column if exists archived_at;
        SQL);
    }
};
