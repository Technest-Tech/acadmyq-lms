<?php

declare(strict_types=1);

/*
| The public "explore the system" demo (SHOWCASE.md). Read only on the isolated showcase deployment:
| how many ready-made academies wait for the next visitor, and when a used one is thrown away.
*/
return [
    // Academies of each kind kept built and unclaimed.
    'ready' => (int) env('SHOWCASE_READY', 3),

    // A waiting academy stops at the minute it was built: hours later, today's lessons all read as not
    // marked. Past this age it is replaced.
    'fresh_hours' => (int) env('SHOWCASE_FRESH_HOURS', 3),

    // Everything alive at once, claimed or waiting. Reached, nothing more is built until some expire.
    'max_live' => (int) env('SHOWCASE_MAX_LIVE', 60),

    // Hours a visitor keeps the academy they opened.
    'keep_hours' => (int) env('SHOWCASE_KEEP_HOURS', 12),
];
