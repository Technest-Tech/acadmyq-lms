<?php

declare(strict_types=1);

namespace App\Services\Ai;

use App\Support\AuthContext;
use Throwable;

/**
 * What the Super Admin's assistant can look up about the SYSTEM, beside the company's numbers
 * ({@see PlatformTools}): is it healthy, what people crash into, which clients' records look wrong,
 * and how any page or rule is built right now. All READ ONLY, and none hands over a person's name.
 */
final class SystemTools
{
    public function __construct(
        private readonly InternalApi $api,
        private readonly SystemSource $source,
        private readonly ErrorLog $errors,
    ) {}

    /** @return list<array{name: string, description: string, inputSchema: array<string, mixed>}> */
    public static function definitions(): array
    {
        $tool = fn (string $name, string $description, array $properties = [], array $required = []): array => [
            'name' => $name, 'description' => $description,
            'inputSchema' => ['type' => 'object', 'properties' => $properties === [] ? new \stdClass : $properties, 'required' => $required, 'additionalProperties' => false],
        ];

        return [
            $tool('system_health', 'Is the system itself running: what is wrong now, scheduled tasks that failed or are late, background jobs that died, the WhatsApp service, storage, and when the running version went live.'),
            $tool('errors', 'The errors people really ran into, gathered: what failed, how many times, first and last time, on which page, for which roles and clients, and the line of code. Both the server\'s errors and pages that crashed in a browser.', [
                'days' => ['type' => 'integer', 'description' => 'How many days back, 1 to 14. Default 7.'],
            ]),
            $tool('data_checks', 'Goes through every running client\'s records and counts what looks wrong: lessons counted twice, teachers without a price, taught lessons paid at zero, students with no lessons, lessons or bills of removed people, bills marked paid with money missing, students entered twice, two open packages. Counts per client, no names of people.', [
                'client' => ['type' => 'string', 'description' => 'Part of one client\'s name; leave out for all'],
            ]),
            $tool('search_code', 'Finds words in the code of the running system: what the screens say, how a page is built, the rule behind a number. One exact word or phrase, any case. Searching the Arabic words of a button or a title in `words` gives their key; searching that key in `screens` gives the page that shows them.', [
                'text' => ['type' => 'string', 'description' => 'The exact words to find'],
                'area' => ['type' => 'string', 'enum' => array_keys(SystemSource::FOLDERS), 'description' => 'screens: the pages and components. words: every text on them, Arabic and English, and the help. server: the rules, the calculations and the database. docs: notes on how things were decided. Leave out for all.'],
            ], ['text']),
            $tool('open_code', 'Opens a file of the running system from a line on (250 lines at a time), or lists what a folder holds.', [
                'path' => ['type' => 'string', 'description' => 'For example apps/web/src/app/(app)/payroll/screen.tsx'],
                'from' => ['type' => 'integer', 'description' => 'The first line. Default 1.'],
            ], ['path']),
        ];
    }

    public static function has(string $name): bool
    {
        return in_array($name, array_column(self::definitions(), 'name'), true);
    }

    /**
     * Never throws: a failure is an answer the model can read.
     *
     * @param  array<string, mixed>  $input
     * @return array{ok: bool, content: string}
     */
    public function run(string $name, array $input): array
    {
        try {
            $data = match ($name) {
                'system_health' => $this->health(),
                'errors' => $this->errors($input),
                'data_checks' => $this->checks($input),
                'search_code' => $this->source->search((string) ($input['text'] ?? ''), isset($input['area']) ? (string) $input['area'] : null),
                'open_code' => $this->source->open((string) ($input['path'] ?? ''), (int) ($input['from'] ?? 1)),
                default => null,
            };
        } catch (Throwable $e) {
            report($e);
            $data = null;
        }

        return $data === null ? PlatformTools::failed() : PlatformTools::told($data);
    }

    /** @return array<string, mixed>|null */
    private function health(): ?array
    {
        $res = $this->api->platform('/admin/system/health');
        if ($res['status'] !== 200) {
            return null;
        }
        $d = $res['data'];

        return [
            'status' => $d['status'],
            'problems' => $d['problems'],
            'running_version_since' => $d['app']['deployed_at'] ?? null,
            'queue' => $d['queue'],
            'tasks_not_ok' => array_values(array_filter($d['tasks'], fn (array $t): bool => $t['state'] !== 'OK')),
            'tasks_ok' => count(array_filter($d['tasks'], fn (array $t): bool => $t['state'] === 'OK')),
            'dead_jobs' => array_map(fn (array $j): array => ['job' => $j['job'], 'at' => $j['failed_at'], 'error' => ErrorLog::scrubbed((string) $j['error'])], array_slice($d['failed_jobs'], 0, 15)),
            'whatsapp_service_up' => $d['gateway']['up'] ?? null,
            'storage' => $d['storage'],
        ];
    }

    /** @return array<string, mixed>|null */
    private function errors(array $in): ?array
    {
        $clients = $this->clients();
        if ($clients === null) {
            return null;
        }
        $days = max(1, min(14, (int) ($in['days'] ?? 7)));
        $faults = $this->errors->gathered($days, array_column($clients, 'name', 'id'));

        return ['days' => $days, 'different_errors' => count($faults), 'times_are' => 'UTC, two hours behind Cairo in winter and three in summer', 'rows' => array_slice($faults, 0, 25)];
    }

    /** @return array<string, mixed>|null */
    private function checks(array $in): ?array
    {
        $clients = $this->clients();
        if ($clients === null) {
            return null;
        }
        $search = PlatformTools::plain((string) ($in['client'] ?? ''));
        $running = array_values(array_filter($clients, fn (array $c): bool => $c['status'] !== 'SUSPENDED' && ($search === '' || str_contains(PlatformTools::plain((string) $c['name']), $search))));
        if ($running === []) {
            return ['error' => 'No running client has that name.'];
        }

        return DataChecks::over(array_map(fn (array $c): array => ['id' => (string) $c['id'], 'name' => (string) $c['name']], $running), app(AuthContext::class));
    }

    /** @return list<array<string, mixed>>|null the clients of the panel's own list, which leaves the deleted out */
    private function clients(): ?array
    {
        $res = $this->api->platform('/admin/clients');

        return $res['status'] === 200 ? ($res['data']['clients'] ?? []) : null;
    }
}
