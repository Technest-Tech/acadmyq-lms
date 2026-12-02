<?php

declare(strict_types=1);

namespace App\Demo;

use Illuminate\Support\Str;

/**
 * Who a demo academy is built as when it is a sales lead's own trial: their academy's name, its
 * own address, and one password for its logins.
 */
final class TrialIdentity
{
    public function __construct(
        public readonly string $name,
        public readonly string $subdomain,
        public readonly string $password,
    ) {}

    /** A demo login moved under this trial's address: `owner@quran.demo` → `owner@try-ab12cd.demo`. */
    public function email(string $demoEmail): string
    {
        return Str::before($demoEmail, '@').'@'.$this->subdomain.'.demo';
    }
}
