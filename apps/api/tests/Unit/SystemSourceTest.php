<?php

declare(strict_types=1);

use App\Services\Ai\ErrorLog;
use App\Services\Ai\SystemSource;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

uses(TestCase::class);

/** What the Super Admin's assistant may read of the server itself: our code and the faults in the log, nothing secret beside them. */
beforeEach(function () {
    $this->root = sys_get_temp_dir().'/system-source-'.bin2hex(random_bytes(6));
    foreach ([
        'apps/api/.env' => 'ANTHROPIC_API_KEY=secret-word',
        'apps/api/app/.hidden.php' => 'secret-word',
        'apps/api/app/Http/Pay.php' => "<?php\n// secret-word lives elsewhere\nfinal class Pay {}",
        'apps/api/app/dump.sql' => 'secret-word',
        'apps/api/storage/logs/laravel.log' => 'secret-word',
        'apps/web/src/pay.test.tsx' => 'secret-word',
        'apps/web/messages/ar.json' => "{\n  \"payroll\": {\n    \"due\": \"x\",\n    \"title\": \"الرواتب\"\n  }\n}",
    ] as $path => $body) {
        @mkdir(dirname("{$this->root}/{$path}"), 0777, true);
        file_put_contents("{$this->root}/{$path}", $body);
    }
    symlink("{$this->root}/apps/api/.env", "{$this->root}/apps/api/app/link.php");
    $this->source = new SystemSource($this->root);
});

afterEach(function () {
    Carbon::setTestNow();
    File::deleteDirectory($this->root);
});

it('opens our own code and nothing beside it', function (string $path) {
    expect($this->source->open($path))->toHaveKey('error');
})->with([
    'apps/api/.env', 'apps/api/app/../.env', '../../etc/passwd', '/etc/passwd', 'apps/api/storage/logs/laravel.log',
    'apps/api/app/.hidden.php', 'apps/api/app/dump.sql', 'apps/api/app/link.php', 'apps/api', '', '.',
]);

it('shows numbered lines, and what a folder holds', function () {
    expect($this->source->open('apps/api/app/Http/Pay.php', 3)['text'])->toBe('3 final class Pay {}')
        ->and($this->source->open('apps/api/app')['holds'])->toBe(['Http/']);
});

it('finds words in the code alone, and names the key of a word on the screen', function () {
    $found = $this->source->search('SECRET-word', null);
    expect(array_column($found['rows'], 'at'))->toBe(['apps/api/app/Http/Pay.php:2'])
        ->and($this->source->search('الرواتب', 'words')['rows'][0]['key'])->toBe('payroll.title');
});

it('gathers the same fault once, without the values it happened with', function () {
    Carbon::setTestNow('2026-12-24 12:00:00');
    $id = '019f5c1c-aaaa-7bbb-8ccc-1234567890ab';
    $crash = '{"message":"TypeError: reading \'icon\'","path":"/i/Ab3dEf6hIj9k","digest":null,"user_id":"'.$id.'","role":"TEACHER","academy_id":"'.$id.'","stack":"x"}';
    file_put_contents("{$this->root}/laravel-2026-12-24.log", implode("\n", [
        '[2026-12-01 09:00:00] production.ERROR: too old',
        "[2026-12-23 09:00:00] production.WARNING: client.error {$crash} ",
        "[2026-12-24 09:00:00] production.WARNING: client.error {$crash} ",
        '[2026-12-24 09:12:52] production.ERROR: SQLSTATE[23503]: Foreign key violation: update on "teachers" (Connection: pgsql, SQL: delete from teachers where phone = +201000000001) {"exception":"[object]',
        'DETAIL:  Key (name)=(Khaled Parent)',
        '#4 /var/www/acadmyq/apps/api/app/Http/Middleware/TenantContextMiddleware.php(103): x',
        '#5 /var/www/acadmyq/apps/api/app/Http/Controllers/People/TeacherController.php(632): delete()',
        '[2026-12-24 10:00:00] production.INFO: fine',
    ]));
    $faults = (new ErrorLog($this->root))->gathered(7, [$id => 'Noor Academy']);
    expect($faults)->toHaveCount(2)
        ->and($faults[0])->toMatchArray(['times' => 2, 'page' => '/i/<link>', 'roles' => ['TEACHER'], 'clients' => ['Noor Academy']])
        ->and($faults[1]['in_code'])->toBe('apps/api/app/Http/Controllers/People/TeacherController.php:632')
        ->and($faults[1]['what'])->toBe('SQLSTATE[23503]: Foreign key violation: update on "teachers"')
        ->and(json_encode($faults))->not->toContain($id)->not->toContain('+2010')->not->toContain('Khaled');
});
