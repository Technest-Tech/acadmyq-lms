<?php

declare(strict_types=1);

use App\Services\Lms\Certificates;
use App\Support\Lms\StorageSweep;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * An issued certificate keeps its own copy of what is printed on it, and can be revoked
 * (docs/lms/v1 V1-11, steps 8 and 9; {@see Certificates}).
 *
 * The names, the design, the words and the pictures are written once, when it is issued. A row of
 * before has none of them: it is drawn as it was, with the names as they are now. The uploaded pictures
 * are foreign keys because that is what {@see StorageSweep} reads before it removes a file.
 *
 * A revoked certificate stays: its serial still answers, and the learner is not issued another.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table course_certificates
              add column learner_name        text,
              add column course_title        text,
              add column design              smallint,
              add column content             jsonb,
              add column logo_url            text,
              add column logo_asset_id       uuid references media_assets(id) on delete set null,
              add column signature_asset_id  uuid references media_assets(id) on delete set null,
              add column signature2_asset_id uuid references media_assets(id) on delete set null,
              add column revoked_at          timestamptz,
              add column revoked_reason      text,
              add constraint course_certificates_copy_whole check ((design is null) = (content is null));
            create unique index course_certificates_serial_idx on course_certificates (academy_id, serial);
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            drop index if exists course_certificates_serial_idx;
            alter table course_certificates
              drop constraint if exists course_certificates_copy_whole,
              drop column if exists revoked_reason,
              drop column if exists revoked_at,
              drop column if exists signature2_asset_id,
              drop column if exists signature_asset_id,
              drop column if exists logo_asset_id,
              drop column if exists logo_url,
              drop column if exists content,
              drop column if exists design,
              drop column if exists course_title,
              drop column if exists learner_name;
        SQL);
    }
};
