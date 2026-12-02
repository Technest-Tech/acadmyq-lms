<?php

declare(strict_types=1);

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * `php artisan sales:import-leads leads.json` — load a list of leads into Super Admin → Sales.
 *
 * For the day the pipeline starts: the leads already sitting in WhatsApp are written up once as a
 * JSON list and entered in one go instead of forty times by hand. Safe to run again: a lead whose
 * phone, handle or (with neither) name is already in the table is skipped, never changed.
 *
 * Each item: name (required), phone, handle, academy_name, source, kind, stage, students_count,
 * offer, follow_up_on (Y-m-d), note. The table's own checks reject a value outside its lists.
 */
final class ImportSalesLeads extends Command
{
    protected $signature = 'sales:import-leads {file : Path to a JSON file holding a list of leads}';

    protected $description = 'Add a JSON list of leads to the Super Admin sales pipeline (existing ones are skipped).';

    private const FIELDS = ['name', 'phone', 'handle', 'academy_name', 'source', 'kind', 'stage', 'students_count', 'offer', 'follow_up_on', 'note'];

    public function handle(): int
    {
        $path = (string) $this->argument('file');
        $items = is_file($path) ? json_decode((string) file_get_contents($path), true) : null;
        if (! is_array($items) || ! array_is_list($items)) {
            $this->error("{$path} is not a JSON list of leads.");

            return self::FAILURE;
        }

        [$added, $skipped] = DB::transaction(function () use ($items): array {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            $added = $skipped = 0;
            foreach ($items as $i => $item) {
                $name = trim((string) ($item['name'] ?? ''));
                if ($name === '') {
                    throw new \InvalidArgumentException('Lead #'.($i + 1).' has no name.');
                }
                $phone = isset($item['phone']) ? (preg_replace('/[\s\-().]/', '', (string) $item['phone']) ?: null) : null;
                $handle = isset($item['handle']) ? (trim((string) $item['handle']) ?: null) : null;

                $known = DB::table('sales_leads')
                    ->when($phone !== null, fn ($q) => $q->where('phone', $phone))
                    ->when($phone === null && $handle !== null, fn ($q) => $q->where('handle', $handle))
                    ->when($phone === null && $handle === null, fn ($q) => $q->where('name', $name)->whereNull('phone')->whereNull('handle'))
                    ->exists();
                if ($known) {
                    $skipped++;

                    continue;
                }

                $row = array_filter(
                    array_intersect_key($item, array_flip(self::FIELDS)),
                    fn ($value): bool => $value !== null && $value !== '',
                );
                $row['name'] = $name;
                unset($row['phone'], $row['handle']);
                $id = DB::table('sales_leads')->insertGetId($row + ['phone' => $phone, 'handle' => $handle]);
                DB::table('sales_lead_events')->insert([
                    'lead_id' => $id,
                    'kind' => 'STAGE',
                    'body' => 'Lead imported ('.($row['stage'] ?? 'NEW').')',
                ]);
                $added++;
            }

            return [$added, $skipped];
        });

        $this->info("Added {$added} lead(s); skipped {$skipped} already in the pipeline.");

        return self::SUCCESS;
    }
}
