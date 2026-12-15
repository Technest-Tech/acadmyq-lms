<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Demo\TrialAcademies;
use App\Http\Controllers\Controller;
use App\Jobs\BuildTrialAcademyJob;
use App\Support\AcademyUrl;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class SelfTrialController extends Controller
{
    private function enabled(): bool
    {
        return config('billing.web_trial') && ! in_array(config('mail.default'), ['log', 'array'], true);
    }

    public function status(): JsonResponse
    {
        return response()->json(['enabled' => $this->enabled()])->header('Cache-Control', 'no-store');
    }

    public function start(Request $request): JsonResponse
    {
        abort_unless($this->enabled(), 404);
        $data = $request->validate([
            'email' => ['required', 'email:rfc', 'max:180'],
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'phone' => ['required', 'string', 'min:6', 'max:32'],
            'academy' => ['required', 'string', 'min:2', 'max:120'],
            'kind' => ['required', Rule::in(array_keys(TrialAcademies::KINDS))],
            'offer' => ['nullable', 'string', 'max:250'],
            'consent' => ['accepted'],
            'website' => ['prohibited'],
        ]);
        $key = hash('sha256', strtolower(trim($data['email'])));
        abort_unless(Cache::add('trial-send:'.$key, true, 90), 429);
        $nonce = Str::random(48);
        $code = (string) random_int(100000, 999999);
        Cache::put('trial-code:'.$nonce, [$key, hash('sha256', $code), $data], 600);
        Mail::raw("رمز تأكيد حساب Acadmyq التجريبي / Trial verification code\n".$code."\nصالح لمدة عشر دقائق. Valid for 10 minutes.", fn ($m) => $m->to($data['email'])->subject('Acadmyq · رمز التحقق'));

        return response()->json(['nonce' => $nonce])->header('Cache-Control', 'no-store');
    }

    public function verify(Request $request, TrialAcademies $trials): JsonResponse
    {
        abort_unless($this->enabled(), 404);
        $input = $request->validate(['nonce' => ['required', 'string', 'size:48', 'alpha_num'], 'code' => ['required', 'digits:6']]);
        $ref = 'trial-code:'.$input['nonce'];
        $entry = Cache::get($ref);
        if ($entry) {
            Cache::add($ref.':tries', 0, 600);
            abort_if(Cache::increment($ref.':tries') > 5, 429);
        }
        if (! $entry || ! hash_equals($entry[1], hash('sha256', (string) $input['code']))) {
            throw ValidationException::withMessages(['code' => 'Invalid or expired code.']);
        }
        [$key,,$data] = $entry;
        $limit = 'trial-reserved:'.$key;
        abort_unless(Cache::add($limit, true, now()->addDays(30)), 429);
        Cache::forget($ref);
        try {
            $id = (string) Str::uuid();
            $academyId = $this->platform(function () use ($id, $data, $trials) {
                DB::table('sales_leads')->insert(['id' => $id, 'name' => $data['name'], 'academy_name' => $data['academy'], 'phone' => $data['phone'], 'kind' => $data['kind'] === 'quran' ? 'QURAN' : 'COURSES', 'source' => 'WEBSITE', 'offer' => $data['offer'] ?? null, 'note' => 'Verified · '.$data['email']]);

                return $trials->reserve($id, $data['kind'], $data['academy'])->trial_academy_id;
            });
        } catch (\Throwable $e) {
            Cache::forget($limit);
            throw $e;
        }
        $ticket = Str::random(64);
        Cache::put('trial-ticket:'.hash('sha256', $ticket), $academyId, 900);
        BuildTrialAcademyJob::dispatch($id);

        return response()->json(['ticket' => $ticket])->header('Cache-Control', 'no-store');
    }

    public function progress(Request $request): JsonResponse
    {
        abort_unless($this->enabled(), 404);
        $ticket = $request->validate(['ticket' => ['required', 'string', 'size:64', 'alpha_num']])['ticket'];
        $id = Cache::get('trial-ticket:'.hash('sha256', $ticket));
        abort_unless($id, 404);
        $payload = $this->platform(function () use ($id) {
            $row = DB::table('sales_leads')->where('trial_academy_id', $id)->first();
            if (! $row || $row->trial_status !== 'READY' || ! $row->trial_expires_at || strtotime($row->trial_expires_at) <= time()) {
                return ['status' => ($row->trial_status ?? null) === 'BUILDING' ? 'BUILDING' : 'FAILED'];
            }

            return ['status' => 'READY', 'url' => AcademyUrl::origin($row->trial_academy_id).'/login', 'user' => $row->trial_email, 'password' => $row->trial_password, 'expires' => $row->trial_expires_at];
        });

        return response()->json($payload)->header('Cache-Control', 'no-store');
    }

    private function platform(callable $task): mixed
    {
        return DB::transaction(function () use ($task) {
            DB::statement("select set_config('app.current_academy_id', '', true)");
            DB::statement("select set_config('app.current_role', 'SUPER_ADMIN', true)");

            return $task();
        });
    }
}
