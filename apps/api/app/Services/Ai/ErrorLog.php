<?php

declare(strict_types=1);

namespace App\Services\Ai;

/**
 * The errors people ran into, read off the server's own log and gathered: the same fault once, with
 * how often, when last, on which page and in which line of our code. Both kinds are there: what
 * failed on the server, and a page that crashed in someone's browser (`client.error`).
 *
 * A log line can carry anything (a query's values, a name), so only the fault's own words leave
 * here: the values after a query are cut, and ids, emails, numbers and quoted values are blanked.
 */
final class ErrorLog
{
    /** The end of a day's file that is read: a day that wrote more is a flood of the same thing. */
    private const MAX_BYTES = 6_000_000;

    private readonly string $folder;

    public function __construct(?string $folder = null)
    {
        $this->folder = $folder ?? storage_path('logs');
    }

    /**
     * @param  array<string, string>  $clients  academy id => name
     * @return list<array<string, mixed>> the commonest first
     */
    public function gathered(int $days, array $clients): array
    {
        $since = now()->subDays($days)->format('Y-m-d H:i:s');
        $faults = [];
        foreach (glob($this->folder.'/laravel*.log') ?: [] as $file) {
            if (filemtime($file) < now()->subDays($days)->getTimestamp()) {
                continue;
            }
            $body = (string) file_get_contents($file, false, null, max(0, (int) filesize($file) - self::MAX_BYTES));
            foreach (preg_split('/^(?=\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\])/m', $body) ?: [] as $entry) {
                if (preg_match('/^\[([\d :-]{19})\] \w+\.(\w+): (.*)/', $entry, $m) !== 1 || $m[1] < $since || ! in_array($m[2], ['WARNING', 'ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY'], true)) {
                    continue;
                }
                $browser = str_starts_with($m[3], 'client.error');
                $what = $browser ? (self::field($entry, 'message') ?? 'unknown') : $m[3];
                $what = self::scrubbed($what);
                $page = $browser ? self::scrubbed(self::field($entry, 'path') ?? '') : null;
                $key = $what.'|'.$page;

                $fault = $faults[$key] ?? ['kind' => $browser ? 'page crashed in the browser' : 'server '.strtolower($m[2]), 'what' => $what, 'page' => $page, 'in_code' => null, 'times' => 0, 'first' => $m[1], 'last' => $m[1], 'roles' => [], 'clients' => []];
                $fault['times']++;
                $fault['first'] = min($fault['first'], $m[1]);
                $fault['last'] = max($fault['last'], $m[1]);
                $fault['in_code'] ??= $browser ? null : self::ours($entry);
                if ($browser) {
                    $fault['roles'][self::field($entry, 'role') ?? ''] = true;
                    $fault['clients'][$clients[self::field($entry, 'academy_id') ?? ''] ?? ''] = true;
                }
                $faults[$key] = $fault;
            }
        }
        usort($faults, fn (array $a, array $b): int => [$b['times'], $b['last']] <=> [$a['times'], $a['last']]);

        return array_map(fn (array $f): array => array_filter(
            ['roles' => array_values(array_filter(array_keys($f['roles']))), 'clients' => array_values(array_filter(array_keys($f['clients'])))] + $f,
            fn (mixed $v): bool => $v !== null && $v !== [] && $v !== '',
        ), $faults);
    }

    /** One field of the details a line ends with. They are read as text: a browser's message may break the line. */
    private static function field(string $entry, string $name): ?string
    {
        return preg_match('/"'.$name.'":"((?:[^"\\\\]|\\\\.)*)"/s', $entry, $m) === 1 ? stripcslashes(str_replace('\\/', '/', $m[1])) : null;
    }

    /** The first line of our own code the fault passed through, as the source look-up names it. */
    private static function ours(string $entry): ?string
    {
        preg_match_all('~/(apps/api/app/[\w/]+\.php)[(:](\d+)~', $entry, $m, PREG_SET_ORDER);
        foreach ($m as $at) {
            if (! str_contains($at[1], '/Middleware/') && ! str_ends_with($at[1], '/Tenancy.php')) {
                return $at[1].':'.$at[2];
            }
        }

        return null;
    }

    /** A fault's own words, without the values it happened with. */
    public static function scrubbed(string $text): string
    {
        $text = (string) strtok($text, "\n");
        $text = (string) preg_replace('/ ?(\(Connection: |\(SQL: |DETAIL: |\{").*$/s', '', $text);
        $text = (string) preg_replace('/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22,}/i', '<id>', $text);
        $text = (string) preg_replace('/[^\s@"\']+@[^\s@"\']+\.\w+/', '<email>', $text);
        $text = (string) preg_replace('/\+?\d{7,}/', '<number>', $text);
        $text = (string) preg_replace('~(/(?:i|f|p|r|rc)/)[\w-]+~', '$1<link>', $text);

        return mb_strimwidth(trim($text), 0, 300, '…');
    }
}
