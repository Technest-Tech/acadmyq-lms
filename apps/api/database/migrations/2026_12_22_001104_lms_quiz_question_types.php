<?php

declare(strict_types=1);

use App\Services\Lms\Quizzes\QuestionGrader;
use App\Support\Lms\StorageSweep;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Questions that are not a list of choices, and pictures and sound (docs/lms/v1 V1-11, step 4).
 *
 * `quiz_questions.spec`: what the new types are asked and marked by, right answers included; its shape
 * per type is {@see QuestionGrader}'s. Null for the three types whose answer is in `quiz_options`.
 * `quiz_answers.response`: what a learner answered to them.
 *
 * Every file is a foreign key to `media_assets`, because that is what {@see StorageSweep} reads before
 * it removes one. `quiz_attempt_media` is the same promise for the papers: a file taken off a question
 * is still on the paper of whoever was given it.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table quiz_questions
              drop constraint if exists quiz_questions_type_check,
              add constraint quiz_questions_type_check
                check (type in ('SINGLE','MULTIPLE','TRUE_FALSE','TEXT','NUMBER','MATCH','ORDER','BLANKS')),
              add column spec jsonb,
              add column media_asset_id uuid references media_assets(id) on delete set null;
            alter table quiz_options
              add column media_asset_id uuid references media_assets(id) on delete set null;
            create index quiz_questions_media_idx on quiz_questions (media_asset_id) where media_asset_id is not null;
            create index quiz_options_media_idx on quiz_options (media_asset_id) where media_asset_id is not null;

            alter table quiz_answers add column response jsonb;

            create table quiz_attempt_media (
              academy_id     uuid not null references academies(id) on delete cascade,
              attempt_id     uuid not null references quiz_attempts(id) on delete cascade,
              media_asset_id uuid not null references media_assets(id) on delete cascade,
              primary key (attempt_id, media_asset_id)
            );
            create index quiz_attempt_media_asset_idx on quiz_attempt_media (media_asset_id);

            alter table quiz_attempt_media enable row level security;
            alter table quiz_attempt_media force row level security;
            create policy tenant_isolation on quiz_attempt_media
              using (academy_id = app.current_academy_id())
              with check (academy_id = app.current_academy_id());
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop policy if exists tenant_isolation on quiz_attempt_media;
            drop table if exists quiz_attempt_media;
            alter table quiz_answers drop column if exists response;
            alter table quiz_options drop column if exists media_asset_id;
            alter table quiz_questions
              drop column if exists media_asset_id,
              drop column if exists spec,
              drop constraint if exists quiz_questions_type_check;
            alter table quiz_questions
              add constraint quiz_questions_type_check check (type in ('SINGLE','MULTIPLE','TRUE_FALSE')) not valid;
        SQL);
    }
};
