<?php

declare(strict_types=1);

/**
 * Claude (Anthropic) — the one place the platform's AI settings live. Every call goes through
 * App\Services\Ai\Claude and is charged to the academy that made it (App\Services\Ai\AiBudget).
 *
 * The key is the PLATFORM's key: academies never hold one. What an academy may spend is its
 * monthly cap (`ai_settings`, set per client in Super Admin; the defaults below when unset).
 */
return [
    'owner' => [
        'academy' => env('AI_OWNER_ACADEMY_ID'),
        'user' => env('AI_OWNER_USER_ID'),
        'acknowledgement' => env('AI_OWNER_APPROVED_ACK', ''),
        'hybrid' => (bool) env('AI_OWNER_HYBRID', false),
        'fallback' => (bool) env('AI_OWNER_FALLBACK', false),
        /**
         * The owner's academy gets the sales manager's voice, the graded follow-up of what cannot
         * wait and the re-check before a message goes out. Each is switched off by naming it here
         * (comma separated): voice, ladder, recheck.
         */
        'off' => array_values(array_filter(array_map('trim', explode(',', (string) env('AI_OWNER_OFF', ''))))),
        // The day the follow-up to closure went live for that academy (YYYY-MM-DD): its week of measurement starts there.
        'since' => env('AI_OWNER_SINCE'),
    ],

    'api_key' => env('ANTHROPIC_API_KEY'),

    /** Seconds one call to Claude may take before it is given up (it is tried once more). */
    'timeout' => (int) env('AI_TIMEOUT', 45),

    /**
     * The models a client can be put on, cheapest first, with what a million tokens cost in US
     * dollars (Anthropic's price list, 2026-12-10). `cache_read` / `cache_write` are the share of
     * the input price a cached token costs (`cache_write_hour`: one stored for an hour instead of
     * five minutes). A model's `long` prices apply to a prompt longer than
     * `long_after` tokens. The cheapest one is what a client is moved to near its cap.
     *
     * When Anthropic changes a price, change it here: the meter multiplies by these numbers.
     */
    'models' => [
        'claude-haiku-5-5' => [
            'label' => 'Haiku 5.5',
            'input' => 0.10, 'output' => 0.50, 'cache_read' => 0.1, 'cache_write' => 1.25, 'cache_write_hour' => 2,
            'long_after' => 100_000, 'long' => ['input' => 0.50, 'output' => 2.50],
        ],
        'claude-sonnet-5-6' => [
            'label' => 'Sonnet 5.6',
            'input' => 2.00, 'output' => 10.00, 'cache_read' => 0.05, 'cache_write' => 1.25, 'cache_write_hour' => 2,
        ],
        'claude-opus-5-6' => [
            'label' => 'Opus 5.6',
            'input' => 4.00, 'output' => 20.00, 'cache_read' => 0.05, 'cache_write' => 1.25, 'cache_write_hour' => 2,
        ],
    ],

    /** What a client with no row in `ai_settings` gets. */
    'default_model' => env('AI_DEFAULT_MODEL', 'claude-haiku-5-5'),

    /** A client's monthly cap in US cents when none was set for it. */
    'default_monthly_cap_cents' => (int) env('AI_DEFAULT_MONTHLY_CAP_CENTS', 300),

    /**
     * A feature that is asked on a model of its own instead of the client's. Unset, the client's
     * model answers. The review of the WhatsApp conversations and the desks' assistants judge what
     * people did: they are worth a stronger model than the bulk reading.
     */
    'feature_models' => [
        'wa_watch' => env('AI_WA_WATCH_MODEL'),
        'sales_agent' => env('AI_SALES_AGENT_MODEL'),
        'supervision_agent' => env('AI_SUPERVISION_AGENT_MODEL'),
        'payments_agent' => env('AI_PAYMENTS_AGENT_MODEL'),
    ],

    /**
     * Past this share of its cap a client on a dearer model is answered by the cheapest one, so
     * what is left of the month's money lasts. At the cap itself nothing more is answered.
     */
    'downgrade_at' => 0.8,

    /**
     * The platform's own assistant (Super Admin → المساعد). It answers us, not a client, so it has
     * its own model and its own monthly cap and is charged to nobody. It also reads the system's
     * own code and errors to say what to improve, which takes more look-ups and longer answers.
     *
     * `look_seconds`: past this it stops looking and answers with what it has.
     * `deep`: what answers when he asks for a deeper look. It finds causes the quick model misses,
     * and one such question can cost as much as a hundred quick ones, so it is his choice each time.
     */
    'platform' => [
        'model' => env('AI_PLATFORM_MODEL', 'claude-haiku-5-5'),
        'monthly_cap_cents' => (int) env('AI_PLATFORM_MONTHLY_CAP_CENTS', 500),
        'effort' => env('AI_PLATFORM_EFFORT', 'medium'),
        'max_tokens' => 6000,
        'max_steps' => 14,
        /** Earlier questions of the same conversation it is reminded of. */
        'history_turns' => 10,
        'look_seconds' => 28,
        'deep' => [
            'model' => env('AI_PLATFORM_DEEP_MODEL', 'claude-opus-5-6'),
            'look_seconds' => 60,
        ],
    ],

    'assistant' => [
        /** How hard the model thinks: low | medium | high. Lower is cheaper and faster. */
        'effort' => env('AI_ASSISTANT_EFFORT', 'medium'),
        /** The most output (thinking included) one step of an answer may take. */
        'max_tokens' => 4000,
        /** The most calls to Claude one question may take; the last is for the answer itself. */
        'max_steps' => 10,
        /**
         * Past this many seconds it stops looking and answers with what it has. The web server gives
         * up on a request after 60: the look-up under way and the answer itself have to fit in what is left.
         */
        'look_seconds' => 20,
        /** Earlier questions of the same conversation the model is reminded of. */
        'history_turns' => 6,
        /** Questions one person may ask in an hour. */
        'per_user_hourly' => 40,
        /** The most rows one look-up hands to the model. */
        'max_rows' => 60,
    ],
];
