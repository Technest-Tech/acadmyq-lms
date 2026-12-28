<?php

declare(strict_types=1);

namespace App\Support;

/**
 * The canonical catalog of PLAN-gated features (Sprint 9 §3) — the entitlement counterpart of
 * PermissionCatalog. Where PermissionCatalog lists RBAC capabilities ("is this ROLE allowed?"),
 * this lists the feature keys and numeric limits a plan/add-on can grant or cap ("does this
 * ACADEMY's PLAN include it?"). Resolution lives in App\Support\Entitlement.
 *
 * This is the source the admin catalog UI reads so plan/add-on forms offer known keys instead
 * of free text. Adding a feature is a two-line change here PLUS the code that gates on it
 * (an `entitled:` route or an Entitlement::check call) — capabilities fail closed, so a key
 * with no gate simply does nothing until something checks it.
 */
final class FeatureCatalog
{
    /**
     * Capability keys a plan's `features.capabilities` (or an add-on's `feature_key`) can grant.
     *
     * @return array<string, string> key => human label
     */
    public const CAPABILITIES = [
        'invoicing' => 'Invoice management & billing',
        'payroll' => 'Teacher payout calculation',
        'certificates' => 'Student certificates',
        'whatsapp.automation' => 'WhatsApp automation & notifications',
        'whatsapp.group_reminders' => 'WhatsApp page — the academy links its number and launches lesson reminders (groups, private or both)',
        'whatsapp.assistant' => 'WhatsApp assistant — the academy makes one group from the panel; its number posts the day\'s summary (lessons, trials) there at the chosen hours and answers typed requests',
        'whatsapp.desks' => 'WhatsApp desks — sales, supervision and payments each get their own numbers: extra numbers that send a desk\'s reminders, numbers linked for reading only, and a choice of where every reminder goes (a staff group or a person privately)',
        'staff' => 'Non-teaching staff management',
        'custom_roles' => 'Custom roles & permissions builder',
        'trials' => 'Free trials pipeline & availability matcher',
        'crm' => 'CRM — leads pipeline & follow-ups',
        'student_reports' => 'Student progress reports (teacher→owner review)',
        'audit.full' => 'Full audit history (beyond 30 days)',
        'report_field.custom' => 'Custom report fields',
        'supervision' => 'Supervision — lesson following & marking statistics',
        'packages' => 'Lesson packages (hour-based billing)',
        'teacher_quality' => 'Teacher quality rubric, discounts & awards',
        'financial_statistics' => 'Financial statistics & exchange rates',
        'report_card' => 'Report card image (shareable lesson/trial report)',
        'lesson_report' => 'Structured lesson report — the academy\'s own form and WhatsApp message',
        'groups' => 'Group classes — groups, members, timetable & attendance',
        'accounting' => 'Accounting — numbered receipts, partial payments, balances & collection sheets',
        'centre' => 'Centre mode — lesson subscriptions of its own (centre_subscriptions), groups first, any student on a manual lesson, salary blocks',
        'packages_in_lessons' => 'Packages in lessons — a block counts lessons, not minutes: each lesson takes one whatever its length (the length only pays the teacher)',
        'student_cancel_charged' => 'A student\'s cancellation counts as a lesson taken — charged (off the package, or on the bill) unless the office says not to; teachers\' pay unchanged',
        'course_students' => 'Course-only students — a student may join on a group alone (no private lessons), and a finished course turns its course-only students into former students in one go',
        'payroll_by_group' => 'Salary by group — a teacher\'s salary lessons read group by group (and student by student), not as one list by date',
        'lesson40_price' => 'A fixed 40-minute price — an hourly teacher may carry their own price for a 40-minute lesson, paid instead of two thirds of the hour',
        'group_pay_backdate' => 'Group pay on past lessons — changing what a group pays its teacher asks whether the lessons already paid follow the new price too, or only the lessons from now',
        'salary_rewards' => 'Rewards by date — every reward or deduction carries the day it is for, and a salary window shows only those dated inside it; a "+" beside each teacher\'s rewards adds one from the salary table',
        'roster_archive' => 'Archive and delete for good — a teacher or an employee can be archived and brought back, or deleted for good: off every list, with the lessons they gave kept for the families\' accounts',
        'group_subscription_lessons' => 'Group lessons on the student\'s page — each of the student\'s subscriptions in a group shows its own lessons, like a private one, without opening the group',
        'term_break' => 'Term break — the office types the term\'s last day and the day work resumes: no lessons and no new charges between them, and a month the term\'s end cuts short is charged for its lessons before it only',
        'profit_draws' => 'Draws from the profit (owner only) — the owner takes money out of an account against a month\'s profit, not as an expense, and reads the month: income, expenses, profit and how it was spent',
        'manual_lessons' => 'Lessons by hand — timetables stop producing lessons: none is created ahead, the planned ones not yet started are removed, and the office or the teacher adds every lesson by hand',
        'modern_look' => 'Modern look — the new workspace design (cards, sidebar, slim dashboard) in the academy\'s own colours',
        'courses_art' => 'Courses & curricula theme — the modern look in ocean blue and coral, no ornaments, and a books-and-course banner picture (switches the modern look on with it)',
        'video.conferencing' => 'Video classroom (self-hosted rooms & recordings)',
        'video.only' => 'Video-only workspace (the panel shows the video classroom only)',
        'lms' => 'LMS — online courses (course builder & learner site)',
        'lms.only' => 'LMS-only workspace (the panel shows the course platform only)',
        'crm_inbox' => 'Sales WhatsApp lines — the sales reps\' own numbers are linked for reading only: a new number that writes becomes a lead, the staff group is told when a customer waits too long, and Claude writes a summary and next step on each conversation (needs CRM; customer chats pass through the server)',
        'ai.assistant' => 'AI assistant — the academy\'s people ask about its lessons, students, bills and teachers in plain words and Claude answers from the academy\'s own data (read only; each client has a model and a monthly cap)',
    ];

    /**
     * Numeric limit keys a plan's `features.limits` can cap (null/absent ⇒ unlimited / fail open).
     * `recordingRetentionDays` is a cap of a different shape — null/absent falls back to the global
     * LIVEKIT_RECORDING_RETENTION_DAYS default rather than "forever".
     *
     * @return array<string, string> key => human label
     */
    public const LIMITS = [
        'maxStudents' => 'Max students',
        'maxTeachers' => 'Max teachers',
        'maxRooms' => 'Video — max rooms',
        'maxRoomParticipants' => 'Video — max participants per room',
        'recordingRetentionDays' => 'Video — recording retention (days)',
        'maxCourses' => 'LMS — max published courses',
        'maxLearners' => 'LMS — max learners',
        'maxStorageGb' => 'LMS — media storage (GB)',
    ];

    /**
     * Boolean plan flags, also stored in `features.limits` (as 1/0). They FAIL OPEN — an absent flag
     * means "allowed", so legacy/uncapped plans keep working and a plan only ever RESTRICTS a feature
     * by explicitly setting it to 0. Rendered as checkboxes (not number inputs) in the plan form.
     *
     * @return array<string, string> key => human label
     */
    public const FLAGS = [
        'recordingAllowed' => 'Video — recording allowed',
        'monitorAllowed' => 'Video — supervisor (monitor) mode allowed',
    ];

    /**
     * The video-specific limit + flag keys (a subset of LIMITS ∪ FLAGS). When a Super Admin assigns
     * an academy a per-academy video TIER (academies.video_plan_id), only THESE keys are taken from
     * that tier's `features.limits` — every other limit (maxStudents, …) still comes from the
     * academy's own plan. Keeps the per-academy video override scoped to video.
     *
     * @var list<string>
     */
    public const VIDEO_LIMIT_KEYS = [
        'maxRooms',
        'maxRoomParticipants',
        'recordingRetentionDays',
        'recordingAllowed',
        'monitorAllowed',
    ];

    /**
     * The LMS-specific limit keys (a subset of LIMITS) — the course-platform twin of
     * VIDEO_LIMIT_KEYS. They are the only keys taken from the LMS module subscription: its plan
     * contributes them as the client's course-platform TIER, and a Super Admin can override any of
     * them per academy from /admin/lms (stored in the LMS sub's `overrides.limits`). Every other
     * limit (maxStudents, …) still comes from the academy's primary plan, so an LMS grant never
     * alters the school side of a multi-module client.
     *
     * @var list<string>
     */
    public const LMS_LIMIT_KEYS = [
        'maxCourses',
        'maxLearners',
        'maxStorageGb',
    ];

    /**
     * Capabilities that must NEVER be part of a general "all features" plan bundle — each one flips
     * the academy into a single-module WORKSPACE where the web panel collapses its nav to that module
     * alone, so granting one to a full plan (FREE/PRO) would wrongly hide the rest of the academy:
     *
     *  - `video.only` → the Meet Plan workspace (video classroom only).
     *  - `lms.only`   → the course-platform workspace (LMS dashboard/courses/learners/codes only).
     *
     * Only the single-module plans, seeded by their own migrations, carry these.
     *
     * @var list<string>
     */
    public const WORKSPACE_EXCLUSIVE_CAPABILITIES = [
        'video.only',
        'lms.only',
    ];

    /**
     * The four CLIENT TYPES (docs/superadmin-modules/05-MODULES-NOT-PACKAGES §2) and the modules each
     * may hold. The type is a hard constraint, not a hint: a MANAGEMENT client can add Video and
     * WhatsApp but never the course platform, and a course platform can add WhatsApp for its order
     * messages (App\Services\Lms\LmsWhatsApp) and nothing else.
     *
     * @var array<string, list<string>>
     */
    public const CLIENT_TYPE_MODULES = [
        'MANAGEMENT' => ['MANAGEMENT', 'VIDEO', 'WHATSAPP'],
        'VIDEO' => ['VIDEO'],
        'WHATSAPP' => ['WHATSAPP'],
        'LMS' => ['LMS', 'WHATSAPP'],
    ];

    /** The module a client of each type must always hold (its identity module). */
    public const CLIENT_TYPE_PRIMARY = [
        'MANAGEMENT' => 'MANAGEMENT',
        'VIDEO' => 'VIDEO',
        'WHATSAPP' => 'WHATSAPP',
        'LMS' => 'LMS',
    ];

    /**
     * MODULE → the capabilities it owns (§3). This replaces `plans.features.capabilities`: a live,
     * grantable module subscription grants EVERY key listed here for that module, and the only thing
     * that ever takes one away is a per-client switch in the client profile
     * (`module_subscriptions.overrides.disabled`) or the platform kill-switch.
     *
     * A capability belongs to exactly ONE module — that is what makes "disable this feature for this
     * client" unambiguous. The workspace-exclusive keys (video.only / lms.only) are NOT here: they
     * are derived from the client's type, never granted by a subscription.
     *
     * @var array<string, list<string>>
     */
    public const MODULE_CAPABILITIES = [
        'MANAGEMENT' => [
            'invoicing',
            'payroll',
            'certificates',
            'staff',
            'custom_roles',
            'trials',
            'crm',
            'student_reports',
            'audit.full',
            'report_field.custom',
            'supervision',
            'packages',
            'teacher_quality',
            'financial_statistics',
            'report_card',
            'lesson_report',
            'groups',
            'accounting',
            'centre',
            'packages_in_lessons',
            'student_cancel_charged',
            'course_students',
            'payroll_by_group',
            'lesson40_price',
            'group_pay_backdate',
            'salary_rewards',
            'roster_archive',
            'group_subscription_lessons',
            'profit_draws',
            'term_break',
            'manual_lessons',
            'modern_look',
            'courses_art',
            'ai.assistant',
            'crm_inbox',
        ],
        'VIDEO' => ['video.conferencing'],
        'WHATSAPP' => ['whatsapp.automation', 'whatsapp.group_reminders', 'whatsapp.assistant', 'whatsapp.desks'],
        'LMS' => ['lms'],
    ];

    /**
     * Module capabilities that are OPT-IN: the module grants them only once a Super Admin switches
     * them ON for a client (`module_subscriptions.overrides.enabled`), where every other capability
     * is granted until switched off. For a feature that changes how an existing workflow behaves —
     * `accounting` turns "mark paid" into numbered receipts — so no client, new or existing, ever
     * gets it by default.
     *
     * @var list<string>
     */
    public const OPT_IN_CAPABILITIES = [
        'accounting',
        // The centre's ways on the shared screens (docs/groups/01-ACCOUNTING.md): a Quran academy
        // never sees them unless a Super Admin switches the client over.
        'centre',
        // Replaces the free-text lesson report with the academy's own form and message: a client
        // keeps writing reports the way it always has until a Super Admin switches it on.
        'lesson_report',
        // Starts posting into the WhatsApp groups of a client's families: never a surprise.
        'whatsapp.group_reminders',
        // Makes a WhatsApp group and reads what is typed in it (Alrayan first, 2026-12-08).
        'whatsapp.assistant',
        // Sales, supervision and payments with numbers of their own (Alrayan, 2026-12-26): more
        // numbers linked and reminders leaving from them, so only where Ahmed sets it up.
        'whatsapp.desks',
        // The new workspace design for an academy that is not a centre (a centre always has it): the
        // whole panel changes in front of the client's staff, so only for the clients we pick.
        'modern_look',
        // The courses & curricula theme for an academy that teaches courses and curricula, not the
        // Quran (EnglishSpirit and the like, 2026-11-10): the modern look in its own colours and picture.
        'courses_art',
        // A Quran academy's packages counted in lessons, not minutes (2026-11-15): the clients we try
        // it with first, because their running blocks are converted (`packages:count-in-lessons`).
        'packages_in_lessons',
        // A lesson the student cancels is a lesson taken (Alrayan, 2026-11-17): changes what every
        // cancellation costs a family, so only for the clients who ask.
        'student_cancel_charged',
        // Students who come for one group or course only (Ana Muslim, 2026-11-21): the "group only"
        // choice on the new-student form and "make them former students" when a course ends.
        'course_students',
        // A salary's lessons read group by group, and a fixed price for a 40-minute lesson (Lingo,
        // 2026-11-26). One client's ways: Ahmed keeps them to that client only.
        'payroll_by_group',
        'lesson40_price',
        // A group's new teacher price may reach the lessons already paid, when the office says so
        // (Lingo, 2026-11-26) — kept to that client like the two above.
        'group_pay_backdate',
        // Rewards added from the salary row, each with the day it is for (2026-11-29 and 12-26).
        'salary_rewards',
        // A teacher or an employee archived and brought back, or deleted for good with their history
        // kept (2026-12-24 and 12-26).
        'roster_archive',
        // Each of a student's subscriptions in a group with its lessons, on the student's own page
        // (Lingo, 2026-12-19).
        'group_subscription_lessons',
        // The owner's draws from the profit and her month's report, seen by her alone (Lingo, 2026-11-30).
        'profit_draws',
        // The break between two terms: lessons and new charges stop between two dates, and the month
        // the term's end cuts is charged by its lessons (Lingo, 2026-12-12). Changes what a month
        // costs, so only where it is asked for.
        'term_break',
        // Every lesson typed by hand, none made from the timetable (الإحسان, 2026-12-08): how that one
        // client works. Ahmed keeps it to them.
        'manual_lessons',
        // Sends the academy's data to Claude and costs the platform money per question (2026-12-23):
        // only the clients Ahmed switches it on for, each with its own model and monthly cap.
        'ai.assistant',
        // Reads the customers' chats of the sales reps' own WhatsApp numbers (2026-12-23): only for a
        // client who asked for it and whose numbers are for work alone. Alrayan first.
        'crm_inbox',
    ];

    /**
     * MODULE → the limit/flag keys a Super Admin may cap for that module on a client. Absent ⇒
     * unlimited (limits fail open), so a client is uncapped until someone decides otherwise.
     *
     * @var array<string, list<string>>
     */
    public const MODULE_LIMIT_KEYS = [
        'MANAGEMENT' => ['maxStudents', 'maxTeachers'],
        'VIDEO' => self::VIDEO_LIMIT_KEYS,
        'WHATSAPP' => [],
        'LMS' => self::LMS_LIMIT_KEYS,
    ];

    /** The capabilities $module grants, or [] for an unknown module (fail closed). */
    public static function capabilitiesOfModule(string $module): array
    {
        return self::MODULE_CAPABILITIES[$module] ?? [];
    }

    /** The limit/flag keys $module may cap, or [] for an unknown module. */
    public static function limitKeysOfModule(string $module): array
    {
        return self::MODULE_LIMIT_KEYS[$module] ?? [];
    }

    /** The module that owns $capability, or null when nothing does (add-on keys, unknown keys). */
    public static function moduleOfCapability(string $capability): ?string
    {
        foreach (self::MODULE_CAPABILITIES as $module => $keys) {
            if (in_array($capability, $keys, true)) {
                return $module;
            }
        }

        return null;
    }

    /** May a client of $clientType hold $module? Unknown type ⇒ false (fail closed). */
    public static function moduleAllowedForType(string $clientType, string $module): bool
    {
        return in_array($module, self::CLIENT_TYPE_MODULES[$clientType] ?? [], true);
    }

    /**
     * Every capability a full-featured plan (FREE/PRO) may bundle — the whole catalog MINUS the
     * workspace-exclusive ones. Use this instead of `array_keys(CAPABILITIES)` when granting "all
     * features", so a special-purpose capability never leaks into a general plan.
     *
     * @return list<string>
     */
    public static function bundledCapabilities(): array
    {
        return array_values(array_diff(array_keys(self::CAPABILITIES), self::WORKSPACE_EXCLUSIVE_CAPABILITIES));
    }

    /** @return array{capabilities: array<string,string>, limits: array<string,string>, flags: array<string,string>} */
    public static function all(): array
    {
        return [
            'capabilities' => self::CAPABILITIES,
            'limits' => self::LIMITS,
            'flags' => self::FLAGS,
        ];
    }
}
