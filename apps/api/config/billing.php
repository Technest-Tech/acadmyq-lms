<?php

declare(strict_types=1);

/*
| Platform↔Academy subscription billing knobs. These tune the academy's SaaS subscription
| (free trial length, what happens at trial expiry, bill due window) — NOT the per-student
| invoicing engine.
*/
return [
    'web_trial' => (bool) env('WEB_SELF_TRIAL', false),

    // A trainer may open their own course platform from the public site (App\Services\Lms\TrainerSignup).
    // Off until the platform decides to open it; it also needs the trial door above.
    'web_course_signup' => (bool) env('WEB_COURSE_SIGNUP', false),

    // Codes one visitor (IP) may have sent in an hour, over both products (App\Support\EmailProof).
    'web_trial_codes_per_hour' => 6,

    // Default free-trial length for a new academy subscription (days). The FREE plan is sold as
    // a 5-day, full-feature trial; on expiry the subscription pauses (and per
    // 'trial_expiry_suspends' the academy is suspended) until it converts to BASIC/PRO.
    'trial_days' => (int) env('BILLING_TRIAL_DAYS', 5),

    // On trial expiry, also SUSPEND the academy (blocks login until they convert/pay). When
    // false, the trial is only flagged (subscription PAUSED) and the academy keeps access.
    'trial_expiry_suspends' => filter_var(env('BILLING_TRIAL_EXPIRY_SUSPENDS', true), FILTER_VALIDATE_BOOL),

    // Days from issue to due date on a generated academy bill.
    'due_days' => (int) env('BILLING_DUE_DAYS', 7),

    // Default billing interval for a newly activated subscription.
    'default_interval' => env('BILLING_DEFAULT_INTERVAL', 'MONTHLY'),

    // From how many days before its end a trial / a paid period is announced to the client's owner
    // on the course platform's dashboard (App\Support\SubscriptionStanding). In-app only: nothing is
    // sent by email or WhatsApp. A paid period that ended without a renewal is announced from then on.
    'warn_trial_days' => (int) env('BILLING_WARN_TRIAL_DAYS', 3),
    'warn_paid_days' => (int) env('BILLING_WARN_PAID_DAYS', 14),

];
