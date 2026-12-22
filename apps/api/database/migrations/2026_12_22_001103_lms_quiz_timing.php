<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuizAttempts;
use App\Services\Lms\Quizzes\QuizSettings;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A quiz's clock and its order (docs/lms/v1 V1-11, step 3): see {@see QuizSettings} for the settings.
 * Every default is how a quiz works without them.
 *
 * `quiz_attempts.expires_at` is when an open paper ends. Nothing runs on it: the first request that
 * reads the attempt after it hands in what was kept ({@see QuizAttempts::closeOverdue()}).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quizzes
              add column duration_minutes int check (duration_minutes between 1 and 1440),
              add column opens_at timestamptz,
              add column closes_at timestamptz,
              add column retry_wait_minutes int check (retry_wait_minutes between 1 and 43200),
              add column shuffle_questions boolean not null default false,
              add column shuffle_options boolean not null default false,
              add column partial_credit boolean not null default false,
              add column one_by_one boolean not null default false,
              add constraint quizzes_window_chk check (closes_at > opens_at);

            alter table quiz_attempts add column expires_at timestamptz;
            create index quiz_attempts_running_idx on quiz_attempts (academy_id, expires_at)
              where submitted_at is null and expires_at is not null;
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index if exists quiz_attempts_running_idx;
            alter table quiz_attempts drop column if exists expires_at;
            alter table quizzes
              drop constraint if exists quizzes_window_chk,
              drop column if exists duration_minutes,
              drop column if exists opens_at,
              drop column if exists closes_at,
              drop column if exists retry_wait_minutes,
              drop column if exists shuffle_questions,
              drop column if exists shuffle_options,
              drop column if exists partial_credit,
              drop column if exists one_by_one;
        SQL);
    }
};
