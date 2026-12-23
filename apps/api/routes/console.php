<?php

declare(strict_types=1);

use App\Console\Commands\SendLmsPlanMail;
use App\Console\Commands\SweepLmsStorage;
use App\Jobs\AccountsDailyJob;
use App\Jobs\AutoDeductUnreportedSessionsJob;
use App\Jobs\BillGroupMonthsJob;
use App\Jobs\CloseMonthlyInvoicesJob;
use App\Jobs\CloseMonthlyPayoutsJob;
use App\Jobs\ExpireAcademyTrialsJob;
use App\Jobs\FlagOverdueReportsJob;
use App\Jobs\LessonReminderJob;
use App\Jobs\MonthlyStudentBillingJob;
use App\Jobs\OpenFixedSalaryPayoutsJob;
use App\Jobs\PrepaidMonthlyBillingJob;
use App\Jobs\PurgeExpiredRecordingsJob;
use App\Jobs\RollSessionWindowJob;
use App\Jobs\SendSubstituteWeeklyStatementsJob;
use App\Support\JobRuns;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

/*
| The public demo's own deployment (SHOWCASE.md) runs this one line and nothing below it: the reminders,
| bills and statements of the real platform must never go out from sample academies.
*/
if (app()->environment('showcase')) {
    Schedule::command('showcase:keep')->everyMinute()->name('showcase-keep')->withoutOverlapping(20);

    return;
}

/*
| Scheduler heartbeat. Every minute the scheduler stamps the cache with the time it last ran, and
| GET /api/health reports that stamp's age — so "the cron is dead" becomes a number any uptime
| monitor can alert on, instead of something nobody discovers until an academy reports missing
| lessons two months later. Cheap: one cache write per minute.
*/
Schedule::call(function () {
    Cache::put('scheduler.heartbeat_at', now()->toIso8601String(), now()->addDay());
    // The schedule only exists in the console; publish it so Super Admin → System health (a web
    // request) can list every task against when it last actually finished.
    JobRuns::publishSchedule(app(Illuminate\Console\Scheduling\Schedule::class));
})->everyMinute()->name('scheduler-heartbeat');

/*
| DAILY session roll-forward (Sprint 5 §6, §3.8). The generator extends every active academy's
| rolling window (current month → end of next month) and reconciles. Each academy's work runs in
| its own tenant context (Tenancy::withContext) inside the job.
|
| This used to run monthly, on the 1st. Monthly means a single missed or failed run leaves a
| month-shaped hole in the timetable that nothing repairs — which is exactly what happened: the
| run never fired for two months and 19 timetables in one academy simply stopped producing
| lessons, with no error anywhere because the job had never been dispatched. Daily is the same
| idempotent work (a no-op once the window is full, a few hundred milliseconds per academy), and
| it makes every failure mode self-healing: tomorrow's run repairs whatever today's missed, and
| the horizon is never less than a month out.
*/
Schedule::job(new RollSessionWindowJob)->dailyAt('00:30')->name('roll-session-window')->withoutOverlapping();

/*
| Monthly invoice close (Sprint 7). On the 2nd of each month (after the session window has
| been rolled on the 1st) close all OPEN invoices for the previous calendar month across
| every active academy. The job sets its own per-academy tenant context and is idempotent,
| so re-runs for the same period are safe.
*/
Schedule::job(new CloseMonthlyInvoicesJob)->monthlyOn(2, '01:00')->name('close-monthly-invoices')->withoutOverlapping();

/*
| Monthly payout finalize (Sprint 8). On the 3rd of each month (after the session window has
| been rolled on the 1st and invoices closed on the 2nd) finalize all OPEN teacher payouts for
| the previous calendar month across every active academy, sealing each statement immutably.
| The job sets its own per-academy tenant context and is idempotent, so re-runs are safe.
*/
Schedule::job(new CloseMonthlyPayoutsJob)->monthlyOn(3, '01:30')->name('close-monthly-payouts')->withoutOverlapping();

/*
| Daily fixed-salary statements. A teacher on a monthly salary is owed it whether or not they taught,
| so their statement for the month is opened up front instead of waiting for an attended lesson.
| Daily, not on the 1st, so a missed run heals itself the next morning. Idempotent per academy.
*/
Schedule::job(new OpenFixedSalaryPayoutsJob)->dailyAt('00:40')->name('open-fixed-salary-payouts')->withoutOverlapping();

/*
| Daily group-class billing (docs/groups §Money). Raises the month's up-front charge for every member
| of every MONTHLY group — after the roll, so the month's lessons (the pro-rating unit) exist. Daily
| so a missed run heals itself; a no-op once the month is billed.
*/
Schedule::job(new BillGroupMonthsJob)->dailyAt('00:45')->name('bill-group-months')->withoutOverlapping();

/*
| Hourly overdue-report sweep (Notifications "Reports" tab). For every active academy, flag
| sessions that ended ≥2h ago with no report — an in-app alert to the owner(s) plus a reminder
| to the teacher. Idempotent (unique session_id+type), so missed/duplicated runs are harmless;
| each academy's work runs in its own tenant context inside the job.
*/
Schedule::job(new FlagOverdueReportsJob)->hourly()->name('flag-overdue-reports')->withoutOverlapping();

/*
| Hourly unmarked-session deduction (Discounts & Awards page). The money half of the sweep above:
| for every academy that switched the policy ON, dock the teacher for each session still unreported
| past the academy's grace window — same predicate as the overdue flag, so the deduction only ever
| follows a warning the system was already raising. Idempotent (one AUTO_UNREPORTED adjustment per
| session, partial unique index), skips finalized statements, and runs :30 past the hour so the
| owner's alert lands before the money moves. Each academy runs in its own tenant context.
*/
Schedule::job(new AutoDeductUnreportedSessionsJob)->hourlyAt(30)->name('auto-deduct-unreported')->withoutOverlapping();

/*
| Daily free-trial expiry sweep (Platform↔Academy billing). Each morning, for every non-suspended
| academy, ensure a subscription row exists and expire any trial whose window has lapsed — pausing
| the subscription and (per config) suspending the academy until it converts. Idempotent and
| per-academy tenant-isolated, so missed/duplicated runs are harmless.
*/
Schedule::job(new ExpireAcademyTrialsJob)->dailyAt('00:15')->name('expire-academy-trials')->withoutOverlapping();

/*
| Accounts morning (Super Admin → Accounts). Rolls every active subscription in the owner's book up
| to today — a cycle that started overnight is owed and every renewal date is current — then sends
| the money reminders over WhatsApp: the client a week before, the day before and weekly once late;
| the owner one digest. Replaces the monthly platform-bill run and its reminder sweep. Idempotent.
*/
Schedule::job(new AccountsDailyJob)->dailyAt('09:00')->name('accounts-daily')->withoutOverlapping();

/*
| Type 1 automation — monthly student billing over WhatsApp. On the 3rd of each month (after last
| month's invoices are closed on the 2nd), for every academy with the toggle on, send last month's
| unpaid student invoices to their WhatsApp via the academy's own Wasender token (deep-link fallback
| when none). READ-ONLY over invoices; idempotent per (invoice, month).
|
| The 4th and 5th run it again. A bill that went out is skipped by its key; one that failed because
| the gateway was down or the number was not linked that morning gets its second and third chance
| (WhatsAppSender::claimRetry) instead of waiting a month.
*/
/*
| Prepaid monthly billing (Settings → طريقة التحصيل, App\Services\PrepaidMonthly). Daily: an academy that
| bills in advance gets next month's bills from its issue day (27th by default) to the month's end —
| daily so a missed morning heals itself and a student added late still gets the month. Idempotent;
| academies billing after the lessons are read and left alone.
*/
Schedule::job(new PrepaidMonthlyBillingJob)->dailyAt('06:00')->name('prepaid-monthly-billing')->withoutOverlapping();

/*
| Substitutes' weekly statement (أنا مسلم, 2026-11-25): every Saturday from 10:00 academy time, each
| substitute gets last week's (Saturday → Friday) on WhatsApp, where the academy switched it on.
| Hourly, so one line serves every academy clock; the send log's dedupe key sends each one once.
*/
Schedule::job(new SendSubstituteWeeklyStatementsJob)->hourly()->name('substitute-weekly-statements')->withoutOverlapping();

Schedule::job(new MonthlyStudentBillingJob)->monthlyOn(3, '08:00')->name('type1-student-billing')->withoutOverlapping();
Schedule::job(new MonthlyStudentBillingJob)->monthlyOn(4, '08:00')->name('type1-student-billing-retry-1')->withoutOverlapping();
Schedule::job(new MonthlyStudentBillingJob)->monthlyOn(5, '08:00')->name('type1-student-billing-retry-2')->withoutOverlapping();

/*
| Type 2 automation — lesson & trial reminders over WhatsApp. Hourly, for every academy with the
| toggle on, remind students and teachers of sessions starting within the next two hours. Idempotent
| per (session, recipient); each academy uses only its own Wasender token.
*/
Schedule::job(new LessonReminderJob)->hourly()->name('type2-lesson-reminders')->withoutOverlapping();

/*
| WhatsApp group alerts — every minute, tell each client's linked staff groups what just became true:
| a lesson started, a lesson still unmarked N minutes in, a report still missing N hours after the
| lesson, a package running low or ended, a payment recorded. A command run in the background rather
| than a queued job, so a "starting now" is never stuck behind a long transcode on the queue worker.
| Idempotent per (group, alert, subject); overlapping runs cannot double-send (atomic claims).
*/
Schedule::command('whatsapp:group-alerts')->everyMinute()->name('whatsapp-group-alerts')->withoutOverlapping(10)->runInBackground()
    ->onSuccess(fn () => JobRuns::ok('whatsapp-group-alerts'))
    ->onFailure(fn () => JobRuns::failed('whatsapp-group-alerts', 'The command exited with an error — see the schedule log.'));

/*
| WhatsApp assistant — every minute, post the day's summary into the assistant group of each academy
| whose chosen hour has come (opt-in `whatsapp.assistant`). Once per academy, day and hour; an hour
| missed while the number was off is still sent within the hour. A command in the background for the
| same reason as the group alerts above.
*/
Schedule::command('whatsapp:assistant')->everyMinute()->name('whatsapp-assistant')->withoutOverlapping(10)->runInBackground()
    ->onSuccess(fn () => JobRuns::ok('whatsapp-assistant'))
    ->onFailure(fn () => JobRuns::failed('whatsapp-assistant', 'The command exited with an error — see the schedule log.'));

/*
| CRM reminders — every minute, tell the sales WhatsApp group of each academy whose chosen hour has
| come which leads are waiting (payment link sent, trial over, "we'll get back to you", new and
| unanswered). Switched on per academy from the CRM page; once per group, day and hour.
*/
Schedule::command('crm:reminders')->everyMinute()->name('crm-reminders')->withoutOverlapping(10)->runInBackground()
    ->onSuccess(fn () => JobRuns::ok('crm-reminders'))
    ->onFailure(fn () => JobRuns::failed('crm-reminders', 'The command exited with an error — see the schedule log.'));

/*
| Sales WhatsApp lines — every minute: Claude reads the conversations that went quiet, each section's
| staff group is told which customers have waited too long for an answer, and the day's report goes
| out at the desk's hour. Only for academies with a linked line; nothing is sent to a customer.
*/
Schedule::command('crm:inbox')->everyMinute()->name('crm-inbox')->withoutOverlapping(10)->runInBackground()
    ->onSuccess(fn () => JobRuns::ok('crm-inbox'))
    ->onFailure(fn () => JobRuns::failed('crm-inbox', 'The command exited with an error — see the schedule log.'));

/*
| Calls booked on acadmyq.com: every minute, WhatsApp the confirmations and reminders that have come
| due, from Acadmyq's own number. Nothing goes out until that number is linked.
*/
Schedule::command('demo:booking-messages')->everyMinute()->name('demo-booking-messages')->withoutOverlapping(10)->runInBackground()
    ->onSuccess(fn () => JobRuns::ok('demo-booking-messages'))
    ->onFailure(fn () => JobRuns::failed('demo-booking-messages', 'The command exited with an error — see the schedule log.'));

/*
| Daily recording-retention purge (archive/video-platform/docs, V-REC-2). Each morning, for every active
| academy, delete COMPLETED room recordings whose retention window has lapsed so stored video does
| not grow unbounded. Idempotent and per-academy tenant-isolated, so missed/duplicated runs are safe.
*/
Schedule::job(new PurgeExpiredRecordingsJob)->dailyAt('03:30')->name('purge-expired-recordings')->withoutOverlapping();

/*
| Course-platform storage cleanup (docs/lms/14 R6). Each night, per academy: remove upload
| reservations whose link died long ago, FAILED uploads that stored nothing, ladders left under a
| failed video, sources left behind a finished one, and folders no row owns — nothing younger than a
| day, nothing a lesson, cover, book or article points at, never a video being processed. `--nightly`
| removes only on a server where LMS_SWEEP_DELETE is on; until then each night is a preview that
| deletes nothing. `--unused` (files nothing points at) is never scheduled. A background command, not a queued job: a storage listing can outlast the ordinary
| queue's hand-out window. Bounded per run; the next night carries on where this one stopped.
*/
Schedule::command('lms:storage-sweep --nightly')->dailyAt('04:10')->name('lms-storage-sweep')->withoutOverlapping()->runInBackground()
    ->onSuccess(fn () => JobRuns::ok(SweepLmsStorage::class))
    ->onFailure(fn () => JobRuns::failed(SweepLmsStorage::class, 'The command exited with an error — see the schedule log.'));

/*
| Course-platform plan emails (docs/lms/v1 — notifications). Once a morning, tell each trainer whose
| trial or paid period is about to end, or ended in the last days. Each message goes once per period
| (remembered in the cache), so a second run the same day, or a late one, sends nothing twice.
*/
Schedule::command('lms:plan-mail')->dailyAt('09:00')->timezone('Africa/Cairo')->name('lms-plan-mail')->withoutOverlapping()
    ->onSuccess(fn () => JobRuns::ok(SendLmsPlanMail::class))
    ->onFailure(fn () => JobRuns::failed(SendLmsPlanMail::class, 'The command exited with an error — see the schedule log.'));

/*
| Custom-domain DNS checks (docs/custom-domains). Every ten minutes, look at the client domains that
| are still waiting and ask whether they resolve to this server yet; the ones that do become
| VERIFIED, which is the signal the root cert cron waits for. Cheap (one resolver call per waiting
| host, and nothing at all once they are live) and scheduled rather than manual because DNS
| propagation finishes long after whoever set it up has stopped watching the panel.
*/
Schedule::command('domains:verify')->everyTenMinutes()->name('verify-custom-domains')->withoutOverlapping()
    ->onSuccess(fn () => JobRuns::ok('verify-custom-domains'))
    ->onFailure(fn () => JobRuns::failed('verify-custom-domains', 'The command exited with an error — see the schedule log.'));

/*
| Timed student stops (support #5). Every hour, bring back the stopped students whose return date
| has arrived by their academy's own calendar day — subscription, teachers, timetable and lessons
| restored exactly as the desk's "reactivate" does. Idempotent: a returned student has no date left.
*/
Schedule::command('students:resume-paused')->hourlyAt(5)->name('resume-paused-students')->withoutOverlapping()
    ->onSuccess(fn () => JobRuns::ok('resume-paused-students'))
    ->onFailure(fn () => JobRuns::failed('resume-paused-students', 'The command exited with an error — see the schedule log.'));
