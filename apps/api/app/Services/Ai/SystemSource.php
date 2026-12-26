<?php

declare(strict_types=1);

namespace App\Services\Ai;

use FilesystemIterator;
use RecursiveCallbackFilterIterator;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use SplFileInfo;

/**
 * The code this very server is running, read only, for the Super Admin's assistant: how a page is
 * built today is a fact it can look at rather than guess.
 *
 * Only the folders in FOLDERS and the text files in KINDS are ever opened. Nothing hidden (`.env`,
 * `.git`), nothing written by the running app (`storage`), nothing reached through a link that
 * leaves the folder: the path is resolved first and refused unless it still lies inside.
 */
final class SystemSource
{
    public const FOLDERS = [
        'screens' => ['apps/web/src'],
        'words' => ['apps/web/messages', 'apps/web/src/content/help'],
        'server' => ['apps/api/app', 'apps/api/routes', 'apps/api/config', 'apps/api/database/migrations', 'apps/wa-gateway/src'],
        'docs' => ['docs'],
    ];

    private const KINDS = ['php', 'ts', 'tsx', 'css', 'json', 'md'];

    private const MAX_BYTES = 3_000_000;

    private const MAX_MATCHES = 40;

    private const MAX_LINES = 250;

    private readonly string $root;

    public function __construct(?string $root = null)
    {
        $this->root = (string) realpath($root ?? base_path('../..'));
    }

    /** @return array<string, mixed> every line that holds the words, with where it is */
    public function search(string $text, ?string $area): array
    {
        $text = trim($text);
        if (mb_strlen($text) < 2) {
            return ['error' => 'Give at least two letters to look for.'];
        }
        $folders = self::FOLDERS[$area ?? ''] ?? array_values(array_unique(array_merge(...array_values(self::FOLDERS))));

        $rows = [];
        $files = [];
        $total = 0;
        $seen = [];
        foreach ($folders as $folder) {
            foreach ($this->files($folder) as $path => $file) {
                if (isset($seen[$path])) {
                    continue;
                }
                $seen[$path] = true;
                $body = (string) file_get_contents($file);
                if (stripos($body, $text) === false) {
                    continue;
                }
                $lines = explode("\n", $body);
                foreach ($lines as $i => $line) {
                    if (stripos($line, $text) === false) {
                        continue;
                    }
                    $total++;
                    $files[$path] = ($files[$path] ?? 0) + 1;
                    // A few from each file, so one file that repeats a word does not hide the rest.
                    if (count($rows) < self::MAX_MATCHES && $files[$path] <= 6) {
                        $rows[] = array_filter([
                            'at' => $path.':'.($i + 1),
                            'key' => str_starts_with($path, 'apps/web/messages/') ? self::keyOf($lines, $i) : null,
                            'line' => mb_strimwidth(trim($line), 0, 220, '…'),
                        ]);
                    }
                }
            }
        }

        return ['matches' => $total, 'files' => count($files), 'rows' => $rows]
            + ($total > count($rows) ? ['note' => 'Only some matches are listed: look for something more exact, or in one area.'] : []);
    }

    /** @return array<string, mixed> a file's numbered lines, or what a folder holds */
    public function open(string $path, int $from = 1): array
    {
        $path = trim($path, "/ \n");
        $full = $this->allowed($path);
        if ($full === null) {
            return ['error' => 'There is no such file or folder within reach.', 'folders' => array_values(array_unique(array_merge(...array_values(self::FOLDERS))))];
        }
        if (is_dir($full)) {
            $holds = [];
            foreach (new FilesystemIterator($full) as $entry) {
                if ($this->allowed($path.'/'.$entry->getFilename()) !== null) {
                    $holds[] = $entry->getFilename().($entry->isDir() ? '/' : '');
                }
            }
            sort($holds);

            return ['folder' => $path, 'holds' => array_slice($holds, 0, 300)];
        }

        $lines = explode("\n", (string) file_get_contents($full));
        $from = max(1, min($from, count($lines)));
        $shown = array_slice($lines, $from - 1, self::MAX_LINES, true);
        $to = $from + count($shown) - 1;

        return ['file' => $path, 'lines' => count($lines), 'from' => $from, 'to' => $to]
            + ($to < count($lines) ? ['note' => 'Open it again from line '.($to + 1).' for more.'] : [])
            + ['text' => implode("\n", array_map(fn (int $i, string $line): string => ($i + 1).' '.mb_strimwidth($line, 0, 400, '…'), array_keys($shown), $shown))];
    }

    /** The full path of something that may be read; null for everything else. */
    private function allowed(string $path): ?string
    {
        $full = realpath($this->root.'/'.$path);
        if ($full === false || $this->root === '' || ! str_starts_with($full, $this->root.'/')) {
            return null;
        }
        $inside = substr($full, strlen($this->root) + 1);
        $known = collect(self::FOLDERS)->flatten()->contains(fn (string $folder): bool => $inside === $folder || str_starts_with($inside, $folder.'/'));
        if (! $known || preg_match('~(^|/)(\.|node_modules(/|$))~', $inside) === 1) {
            return null;
        }

        return is_dir($full) || (in_array(pathinfo($full, PATHINFO_EXTENSION), self::KINDS, true) && filesize($full) <= self::MAX_BYTES) ? $full : null;
    }

    /** @return iterable<string, string> what may be read under a folder, tests aside: path => full path */
    private function files(string $folder): iterable
    {
        $top = $this->allowed($folder);
        if ($top === null) {
            return;
        }
        $walk = new RecursiveIteratorIterator(new RecursiveCallbackFilterIterator(
            new RecursiveDirectoryIterator($top, FilesystemIterator::SKIP_DOTS),
            fn (SplFileInfo $f): bool => ! str_starts_with($f->getFilename(), '.') && $f->getFilename() !== 'node_modules' && ! $f->isLink(),
        ));
        $found = [];
        foreach ($walk as $file) {
            $name = $file->getFilename();
            if ($file->isFile() && in_array($file->getExtension(), self::KINDS, true) && $file->getSize() <= self::MAX_BYTES && ! str_contains($name, '.test.')) {
                $found[$folder.substr($file->getPathname(), strlen($top))] = $file->getPathname();
            }
        }
        ksort($found);
        yield from $found;
    }

    /** In a file of the screens' words, the whole name of the word on this line ("payroll.title"), read off the indentation. */
    private static function keyOf(array $lines, int $at): ?string
    {
        $names = [];
        $depth = PHP_INT_MAX;
        for ($i = $at; $i >= 0 && $depth > 2; $i--) {
            if (preg_match('/^(\s*)"([^"]+)":/', $lines[$i], $m) === 1 && strlen($m[1]) < $depth) {
                array_unshift($names, $m[2]);
                $depth = strlen($m[1]);
            }
        }

        return $names === [] ? null : implode('.', $names);
    }
}
