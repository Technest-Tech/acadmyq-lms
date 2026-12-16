<?php

declare(strict_types=1);

namespace Database\Seeders;

use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

final class ShowcaseCatalogSeeder extends Seeder
{
    public function run(): void
    {
        abort_unless(app()->environment('showcase') && DB::connection()->getDatabaseName() === 'academiq_showcase', 403);
        $this->call(PermissionSeeder::class);
        Tenancy::withContext(new AuthContext(Audit::SYSTEM_ACTOR_ID, null, 'SUPER_ADMIN', []),
            fn () => app(DemoAcademySeeder::class)->seedPlatformCatalog());
    }
}
