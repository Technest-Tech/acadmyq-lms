<?php

declare(strict_types=1);

use App\Support\Lms\TranscodeClock;

// ffmpeg < the job < the queue's hand-out-again window — resolved once, in order (see the class).
// config/queue.php reads the same three variables for the `transcode` connection's retry_after.
$transcodeClock = TranscodeClock::resolve(
    env('LMS_TRANSCODE_TIMEOUT'),
    env('LMS_TRANSCODE_JOB_TIMEOUT'),
    env('LMS_TRANSCODE_RETRY_AFTER'),
);

return [

    /*
    |--------------------------------------------------------------------------
    | LMS media (docs/lms/04 — VOD)
    |--------------------------------------------------------------------------
    |
    | Uploaded lesson media (video/audio) lives on its own disk. When that disk
    | is an S3-compatible store the upload is a presigned PUT straight to object
    | storage and playback is a short-lived presigned GET — big files never
    | stream through PHP. On a plain `local` disk (dev / CI, and the test fake)
    | there is no presign, so the API mints Laravel *signed* URLs to a proxied
    | PUT / stream route instead — same shape to the client, works everywhere.
    |
    */

    /*
    |--------------------------------------------------------------------------
    | LMS learner site (docs/lms/02)
    |--------------------------------------------------------------------------
    |
    | Each client's public course site is served at `<subdomain>.<root_domain>`
    | (wildcard DNS → the one Next.js app, routed by its middleware). Leave the
    | root domain empty until DNS is configured: the API then reports the site's
    | in-app path (`/learn/<subdomain>`), which serves the same site — so the
    | dashboard's "visit your site" link works in dev and in prod alike. Mirror
    | of the web app's NEXT_PUBLIC_ROOT_DOMAIN.
    |
    */

    /*
    |--------------------------------------------------------------------------
    | Email to learners and trainers (docs/lms/v1 — notifications)
    |--------------------------------------------------------------------------
    |
    | What a course site says by email: to a learner about their account, their
    | order and their certificate; to the trainer about a new order, a receipt
    | waiting for them, a booking request and the end of their plan.
    |
    | `mailer` names one of config/mail.php's mailers. Empty means the default
    | one, which is `log` until an SMTP account is set: messages are then
    | written to the log, and nothing reaches an inbox. `from_address` is the
    | address they leave from; the NAME is always the trainer's site, so a
    | learner sees who they bought from.
    |
    */

    'mail' => [
        'enabled' => filter_var(env('LMS_MAIL', true), FILTER_VALIDATE_BOOL),
        'mailer' => env('LMS_MAILER') ?: null,
        'from_address' => env('LMS_MAIL_FROM_ADDRESS') ?: null,
        // The language of a message when the reader's is not known: a learner has no saved one.
        'locale' => in_array(env('LMS_MAIL_LOCALE', 'ar'), ['ar', 'en'], true) ? env('LMS_MAIL_LOCALE', 'ar') : 'ar',
    ],

    'site' => [
        // The root the learner site hangs off. May carry a PORT for local development
        // (`localhost:3000`) — the web middleware compares hostnames only, so the port is used for
        // link building and ignored when matching. Empty ⇒ report the in-app `/learn/<sub>` path.
        'root_domain' => (string) env('LMS_SITE_ROOT_DOMAIN', ''),

        // Scheme for the generated site URL. `http` for local development; leave at `https` in prod.
        // Mirror of the web app's NEXT_PUBLIC_ROOT_SCHEME.
        'scheme' => (string) env('LMS_SITE_SCHEME', 'https'),
    ],

    /*
    |--------------------------------------------------------------------------
    | The trial of a course platform a trainer opens from the public site
    |--------------------------------------------------------------------------
    |
    | Decided by the product owner on 22 December 2026 (docs/lms/v1/PROGRESS.md).
    | Its length is the course platform's own, apart from the school trial's
    | `billing.trial_days`: a trainer needs time to upload a course before
    | there is anything to try.
    |
    | The caps hold only while the account is a trial (Lms\TrainerSignup writes
    | them as `overrides.trialLimits`, Support\Entitlement reads them while
    | `is_trial`): activating the plan lifts them, and the plan's own caps are
    | then whatever the office sets. A key left EMPTY here is no cap; 0 is a
    | real cap (nothing may be published / nobody may register / no upload).
    | A course platform the office opens itself is not capped by these.
    |
    */

    'trial' => [
        'days' => max(1, (int) env('LMS_TRIAL_DAYS', 7)),
        'limits' => array_filter([
            'maxCourses' => is_numeric($cap = env('LMS_TRIAL_MAX_COURSES', 2)) ? max(0, (int) $cap) : null,
            'maxLearners' => is_numeric($cap = env('LMS_TRIAL_MAX_LEARNERS', 25)) ? max(0, (int) $cap) : null,
            'maxStorageGb' => is_numeric($cap = env('LMS_TRIAL_MAX_STORAGE_GB', 5)) ? max(0, (int) $cap) : null,
        ], fn (?int $cap): bool => $cap !== null),
    ],

    /*
    |--------------------------------------------------------------------------
    | After the trainer's plan lapses (docs/lms/14 R7)
    |--------------------------------------------------------------------------
    |
    | When a course platform's plan ends by its lifecycle (a trial runs out, the
    | module is paused for non-payment) the site stays open to the learners who
    | already have something there and sells nothing new (Lms\SiteStanding).
    | This is how many days that lasts, counted from the lapse; after it the
    | site answers 404 until the plan is renewed. Nothing is deleted.
    |
    | 30 days: decided by the product owner on 22 December 2026. Set EMPTY
    | (`LMS_LAPSED_ACCESS_DAYS=`) for no end, 0 to close at once. It never
    | shortens the trainer's way back: a lapsed owner is offered the renewal at
    | sign-in whatever this says.
    |
    */

    'lapsed_access_days' => is_numeric($lapsedDays = env('LMS_LAPSED_ACCESS_DAYS', 30)) ? max(0, (int) $lapsedDays) : null,

    'media' => [
        // Default to the S3 disk only when object storage is actually configured; otherwise the
        // `local` disk + signed-proxy delivery, so a plain dev box needs zero storage setup.
        'disk' => env('LMS_MEDIA_DISK', env('LMS_S3_KEY', env('LIVEKIT_S3_KEY')) ? 'lms_media' : 'local'),

        // How long a presigned/​signed PUT stays valid — a large upload must finish inside it.
        'upload_ttl_minutes' => (int) env('LMS_UPLOAD_TTL_MINUTES', 60),

        // How long a playback URL stays valid. ONE url backs the whole <video> session (range
        // requests reuse it), so it must outlast a lesson; it also bounds the leak window.
        'playback_ttl_minutes' => (int) env('LMS_PLAYBACK_TTL_MINUTES', 240),

        // Hard per-file ceiling regardless of the plan's storage cap (bytes). 5 GiB.
        'max_upload_bytes' => (int) env('LMS_MAX_UPLOAD_BYTES', 5368709120),

        // Phase 3b — HLS transcode. When ON, a confirmed VIDEO upload goes PROCESSING and a queued
        // TranscodeMediaJob shells to ffmpeg to build an HLS ladder; when OFF (the default, and the
        // storage-less dev box) the source object is served directly as a progressive MP4 (v0). Audio
        // is never transcoded either way. Enable in prod once ffmpeg + a queue worker are in place.
        'transcode' => (bool) env('LMS_TRANSCODE', false),

        // Binaries the transcode worker shells to (on PATH by default; override for a pinned build).
        'ffmpeg_bin' => (string) env('LMS_FFMPEG_BIN', 'ffmpeg'),
        'ffprobe_bin' => (string) env('LMS_FFPROBE_BIN', 'ffprobe'),

        // HLS segment length (seconds) and how long ffmpeg may run before it's killed (seconds).
        'hls_segment_seconds' => (int) env('LMS_HLS_SEGMENT_SECONDS', 6),
        'transcode_timeout_seconds' => $transcodeClock['ffmpeg'],

        // How long the whole queued job may run: ffmpeg plus fetching the source and storing the
        // ladder. Always above ffmpeg's limit and below the transcode queue's retry_after.
        'transcode_job_timeout_seconds' => $transcodeClock['job'],

        // Where the job is queued. A transcode runs for hours, so it rides its OWN queue connection
        // (config/queue.php `transcode`: the same jobs table, a retry_after above the job's limit)
        // and its own queue name, worked by its own worker (deploy/systemd/acadmyq-transcode.service).
        // The ordinary queue keeps its short retry_after and never sees these jobs. With the app on
        // the `sync` driver (tests, a one-off local check) the job simply runs inline.
        'transcode_connection' => (string) env(
            'LMS_TRANSCODE_CONNECTION',
            env('QUEUE_CONNECTION', 'database') === 'sync' ? 'sync' : 'transcode',
        ),
        'transcode_queue' => (string) env('LMS_TRANSCODE_QUEUE', 'transcode'),

        // Scratch space for one transcode: the source plus its ladder, so about twice the largest
        // upload. Empty = the system temp dir.
        'transcode_tmp' => (string) env('LMS_TRANSCODE_TMP', ''),

        // Whether the NIGHTLY cleanup really removes. Off by default: the scheduled run is then a
        // preview that deletes nothing, so a server's bucket is untouched until someone has read a
        // dry run there (`php artisan lms:storage-sweep`) and switched this on. A run by hand with
        // --force removes whatever this says.
        'sweep_delete' => (bool) env('LMS_SWEEP_DELETE', false),

        // The nightly cleanup (`lms:storage-sweep`, docs/lms/14 R6) judges nothing younger than
        // this many hours. Whatever is set here, the grace is never shorter than twice the upload
        // link's lifetime or the transcode queue's whole window — see LmsMedia::sweepGraceSeconds().
        'sweep_grace_hours' => (int) env('LMS_SWEEP_GRACE_HOURS', 24),

        // A stored file that no lesson, cover, book or article points at is only REPORTED by the
        // cleanup, and only once it has been untouched for this many days. Removing such files is a
        // manual run with --unused.
        'sweep_unused_days' => (int) env('LMS_SWEEP_UNUSED_DAYS', 7),
    ],

];
