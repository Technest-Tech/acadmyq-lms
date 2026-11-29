<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * A substitute teacher on one private lesson (أنا مسلم, support request #2, 2026-11-25): another
 * teacher takes the lesson, it is recorded on THEIR account, and it pays by why they covered it.
 * Until now the office marked the lesson "cancelled by the teacher" and typed "تمت احتياطي مع …" in
 * the reason: the substitute was paid outside the system, and a lesson the student did attend came
 * off the student's bill whenever "charge the student" was left unticked.
 *
 *   sessions.original_teacher_id   who was replaced. `teacher_id` becomes the substitute, so the
 *                                  lesson shows on their day, they enter and mark it, and payroll
 *                                  pays them (it always followed `teacher_id`). The generator never
 *                                  realigns such a lesson back to the timetable's teacher.
 *   sessions.substitute_kind       BACKUP (احتياطي: stood in for an absent teacher) | LEAVE (تغطية
 *                                  إجازة: the teacher is on leave). Both or neither.
 *   academy_settings.substitute_backup_rate_minor / substitute_leave_rate_minor
 *                                  the hourly rate each kind pays. Null = the substitute's own rate,
 *                                  the same as any lesson of theirs.
 *   academy_settings.substitute_rate_currency
 *                                  the currency those rates are in (the teachers' own, when saved). A
 *                                  teacher paid in another one is paid their own rate instead.
 *   academy_settings.substitute_weekly_whatsapp
 *                                  every Saturday 10:00 each substitute gets the week's statement
 *                                  (Saturday → Friday) on WhatsApp.
 *
 * Additive and re-runnable.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            alter table sessions
              add column if not exists original_teacher_id uuid references teachers(id),
              add column if not exists substitute_kind text;
            alter table sessions drop constraint if exists sessions_substitute_kind_chk;
            alter table sessions add constraint sessions_substitute_kind_chk
              check (substitute_kind is null or substitute_kind in ('BACKUP', 'LEAVE'));
            alter table sessions drop constraint if exists sessions_substitute_pair_chk;
            alter table sessions add constraint sessions_substitute_pair_chk
              check ((original_teacher_id is null) = (substitute_kind is null));
            create index if not exists sessions_substitute_idx
              on sessions (academy_id, scheduled_at_utc) where original_teacher_id is not null;

            alter table academy_settings
              add column if not exists substitute_backup_rate_minor integer,
              add column if not exists substitute_leave_rate_minor integer,
              add column if not exists substitute_rate_currency text,
              add column if not exists substitute_weekly_whatsapp boolean not null default false;
            alter table academy_settings drop constraint if exists academy_settings_substitute_rates_chk;
            alter table academy_settings add constraint academy_settings_substitute_rates_chk
              check ((substitute_backup_rate_minor is null or substitute_backup_rate_minor >= 0)
                 and (substitute_leave_rate_minor is null or substitute_leave_rate_minor >= 0));

            -- The weekly statement's sends are told apart in the log. The list is rewritten whole,
            -- so it carries every value earlier migrations added.
            alter table automation_send_log drop constraint if exists automation_send_log_automation_type_check;
            alter table automation_send_log add constraint automation_send_log_automation_type_check
              check (automation_type in ('TYPE1_BILLING', 'TYPE2_LESSON', 'MANUAL', 'API', 'LMS', 'GROUP_ALERT', 'GROUP_ABSENCE', 'SUBSTITUTE_WEEKLY'));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            delete from automation_send_log where automation_type = 'SUBSTITUTE_WEEKLY';
            alter table automation_send_log drop constraint if exists automation_send_log_automation_type_check;
            alter table automation_send_log add constraint automation_send_log_automation_type_check
              check (automation_type in ('TYPE1_BILLING', 'TYPE2_LESSON', 'MANUAL', 'API', 'LMS', 'GROUP_ALERT', 'GROUP_ABSENCE'));
            alter table academy_settings
              drop constraint if exists academy_settings_substitute_rates_chk,
              drop column if exists substitute_weekly_whatsapp,
              drop column if exists substitute_rate_currency,
              drop column if exists substitute_leave_rate_minor,
              drop column if exists substitute_backup_rate_minor;
            drop index if exists sessions_substitute_idx;
            alter table sessions
              drop constraint if exists sessions_substitute_pair_chk,
              drop constraint if exists sessions_substitute_kind_chk,
              drop column if exists substitute_kind,
              drop column if exists original_teacher_id;
        SQL);
    }
};
