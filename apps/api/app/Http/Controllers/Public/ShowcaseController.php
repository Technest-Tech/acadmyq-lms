<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Demo\TrialAcademies;
use App\Http\Controllers\Auth\AuthController;
use App\Services\ModuleBilling;
use App\Support\Audit;
use App\Support\AuthContext;
use App\Support\Tenancy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** Only installed on an isolated showcase deployment. Never accept an existing tenant or user ID. */
final class ShowcaseController
{
    public function __invoke(Request $request, TrialAcademies $trials, AuthController $auth, ModuleBilling $modules): JsonResponse
    {
        abort_unless(app()->environment('showcase')
            && DB::connection()->getDatabaseName() === 'academiq_showcase'
            && config('mail.default') === 'array'
            && $request->hasSession(), 404);
        $kind = $request->validate(['kind' => 'required|in:quran,centre'])['kind'];
        $name = $kind === 'quran' ? 'أكاديمية البيان' : 'مركز التفوق';
        $id = (string) Str::uuid();
        $trial = DB::transaction(function () use ($id, $name, $kind, $trials) {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");
            DB::table('sales_leads')->insert([
                'id' => $id, 'name' => $name, 'academy_name' => $name,
                'kind' => $kind === 'quran' ? 'QURAN' : 'COURSES', 'source' => 'WEBSITE',
            ]);

            return $trials->reserve($id, $kind, $name);
        });
        $trials->build($id);
        $ctx = new AuthContext(Audit::SYSTEM_ACTOR_ID, $trial->trial_academy_id, 'SUPER_ADMIN', []);
        Tenancy::withContext($ctx, function () use ($id, $kind, $trial, $modules) {
            abort_unless(DB::table('sales_leads')->where('id', $id)->where('trial_status', 'READY')->exists(), 503);
            if ($kind === 'quran') {
                $modules->setDisabledFeatures($trial->trial_academy_id, 'MANAGEMENT', [], ['modern_look']);
            }
        });
        $request->replace(['email' => $trial->trial_email, 'password' => $trial->trial_password]);

        return $auth->login($request);
    }
}
