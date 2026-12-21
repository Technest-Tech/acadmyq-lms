<?php

declare(strict_types=1);

namespace App\Http\Controllers\Public;

use App\Demo\TrialAcademies;
use App\Demo\WebTrials;
use App\Http\Controllers\Controller;
use App\Jobs\BuildTrialAcademyJob;
use App\Services\Lms\TrainerSignup;
use App\Support\Subdomain;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * A visitor opens their own trial: prove the email, wait for the build, get the login details.
 * Closing the page at any point loses nothing. The same email, proved again with a code, leads back
 * to the same trial ({@see WebTrials}).
 *
 * A request that names the courses product (`intent=courses`) goes through the same steps to a
 * different end: the trainer's own, empty course platform ({@see TrainerSignup}), made in the
 * request itself. A request that names no product is the school-management trial, as it always was.
 */
final class SelfTrialController extends Controller
{
    public function status(Request $request): JsonResponse
    {
        if ($request->query('intent') === TrainerSignup::INTENT) {
            return $this->answer(['enabled' => TrainerSignup::enabled()]);
        }

        return $this->answer(['enabled' => WebTrials::enabled()]);
    }

    /** Ask for a new trial. */
    public function start(Request $request): JsonResponse
    {
        abort_unless(WebTrials::enabled(), 404);
        if ($request->has('intent')) {
            return $this->startCourses($request);
        }

        return $this->sendCode($request->validate([
            'email' => ['required', 'email:rfc', 'max:180'],
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'phone' => ['required', 'string', 'min:6', 'max:32'],
            'academy' => ['required', 'string', 'min:2', 'max:120'],
            'kind' => ['required', Rule::in(array_keys(TrialAcademies::KINDS))],
            'offer' => ['nullable', 'string', 'max:250'],
            'consent' => ['accepted'],
            'website' => ['prohibited'],
        ]));
    }

    /**
     * Ask to go back to a trial opened earlier. The code goes out whether or not there is one: only
     * the owner of the address may learn that, and they do so after typing it.
     */
    public function back(Request $request): JsonResponse
    {
        abort_unless(WebTrials::enabled(), 404);
        if ($request->has('intent')) {
            abort_unless(TrainerSignup::enabled(), 404);

            return $this->sendCode($request->validate([
                'intent' => ['required', Rule::in([TrainerSignup::INTENT])],
                'email' => ['required', 'email:rfc', 'max:180'],
                'website' => ['prohibited'],
            ]));
        }

        return $this->sendCode($request->validate([
            'email' => ['required', 'email:rfc', 'max:180'],
            'website' => ['prohibited'],
        ]));
    }

    public function verify(Request $request, TrialAcademies $trials): JsonResponse
    {
        abort_unless(WebTrials::enabled(), 404);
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
        Cache::forget('trial-send:'.$key); // The wait between codes is for codes nobody typed.
        if (($data['intent'] ?? null) === TrainerSignup::INTENT) {
            return $this->enterCourses($ref, $data);
        }
        $email = $this->address($data['email']);
        $limit = 'trial-reserved:'.$key;
        $new = isset($data['academy']);

        $lead = WebTrials::latest($email);
        $status = $lead === null ? 'NONE' : WebTrials::state($lead)['status'];
        if ($status === 'BUILDING' || $status === 'READY') {
            Cache::forget($ref);

            return $this->answer(['ticket' => WebTrials::ticket((string) $lead->trial_academy_id, WebTrials::PAGE_TTL), 'existing' => true]);
        }
        if (! $new || ($lead?->recent && $status === 'EXPIRED')) {
            Cache::forget($ref);

            return $this->answer(['status' => $status === 'EXPIRED' ? 'EXPIRED' : 'NONE']);
        }
        if ($status === 'FAILED') {
            Cache::forget($limit); // Nothing was built, so the address is free to try again.
        }
        abort_unless(Cache::add($limit, $input['nonce'], now()->addDays(30)), 409);
        Cache::forget($ref);
        try {
            $id = (string) Str::uuid();
            $academyId = WebTrials::platform(function () use ($id, $data, $email, $trials) {
                DB::table('sales_leads')->insert(['id' => $id, 'name' => $data['name'], 'academy_name' => $data['academy'], 'phone' => $data['phone'], 'kind' => $data['kind'] === 'quran' ? 'QURAN' : 'COURSES', 'source' => 'WEBSITE', 'offer' => $data['offer'] ?? null, 'note' => 'Verified · '.$data['email'], 'web_trial_email' => $email]);

                return $trials->reserve($id, $data['kind'], $data['academy'])->trial_academy_id;
            });
        } catch (\Throwable $e) {
            Cache::forget($limit);
            throw $e;
        }
        $job = new BuildTrialAcademyJob($id, true);
        try {
            dispatch($job);
        } catch (\Throwable $e) {
            Cache::forget($limit);
            $job->giveUp($e);
            report($e);

            return response()->json(['message' => 'Trial setup unavailable.'], 503);
        }

        return $this->answer(['ticket' => WebTrials::ticket((string) $academyId, WebTrials::PAGE_TTL)]);
    }

    public function progress(Request $request): JsonResponse
    {
        abort_unless(WebTrials::enabled(), 404);
        $ticket = $request->validate(['ticket' => ['required', 'string', 'size:64', 'alpha_num']])['ticket'];
        $lead = WebTrials::byTicket($ticket);
        if ($lead === null && ($course = TrainerSignup::byTicket($ticket)) !== null) {
            return $this->answer(TrainerSignup::state(...$course));
        }
        abort_unless($lead !== null, 404);

        return $this->answer(WebTrials::state($lead));
    }

    /**
     * Ask for a course platform. The address is checked now, so nobody waits for a code only to
     * hear it is taken; whether the email already has an account is not said until it is proved.
     */
    private function startCourses(Request $request): JsonResponse
    {
        abort_unless(TrainerSignup::enabled(), 404);
        if (is_string($request->input('subdomain'))) {
            $request->merge(['subdomain' => Subdomain::normalize($request->input('subdomain'))]);
        }
        $data = $request->validate(TrainerSignup::rules());
        if (TrainerSignup::addressTaken($data['subdomain'])) {
            throw ValidationException::withMessages(['subdomain' => 'taken']);
        }
        // Kept with the code for ten minutes, so never as typed.
        $data['password'] = Hash::make($data['password']);

        return $this->sendCode($data);
    }

    /**
     * The code was right: open the trainer's course platform, or lead back to the one they have.
     * A failure keeps the code, so the same click works once the fault has passed.
     *
     * @param  array<string, mixed>  $data
     */
    private function enterCourses(string $ref, array $data): JsonResponse
    {
        abort_unless(TrainerSignup::enabled(), 404);
        $email = $this->address($data['email']);
        try {
            $found = app(TrainerSignup::class)->enter($data, $email);
        } catch (\Throwable $e) {
            report($e);

            return response()->json(['message' => 'Trial setup unavailable.'], 503);
        }
        Cache::forget($ref);
        if ($found['status'] !== 'READY') {
            return $this->answer(['status' => $found['status']]);
        }
        if (! $found['existing']) {
            TrainerSignup::welcome($found['academyId'], $email);
        }

        return $this->answer(['ticket' => TrainerSignup::ticket($found['academyId'], $email, WebTrials::PAGE_TTL)] + ($found['existing'] ? ['existing' => true] : []));
    }

    /** @param array<string, mixed> $data what the code will unlock, kept until it is typed */
    private function sendCode(array $data): JsonResponse
    {
        $key = hash('sha256', $this->address($data['email']));
        abort_unless(Cache::add('trial-send:'.$key, true, 90), 429);
        $nonce = Str::random(48);
        $code = (string) random_int(100000, 999999);
        Cache::put('trial-code:'.$nonce, [$key, hash('sha256', $code), $data], 600);
        try {
            $sent = Mail::mailer('trial')->raw("رمز تأكيد حساب Acadmyq التجريبي / Trial verification code\n".$code."\nصالح لمدة عشر دقائق. Valid for 10 minutes.", fn ($m) => $m->to($data['email'])->subject('Acadmyq · رمز التحقق'));
            if (! $sent) {
                throw new \RuntimeException('Trial email was not accepted.');
            }
        } catch (\Throwable $e) {
            Cache::forget('trial-code:'.$nonce);
            Cache::forget('trial-send:'.$key);
            // SMTP errors may include the address or authentication exchange.
            logger()->warning('Trial email delivery failed', ['exception' => $e::class]);

            return response()->json(['message' => 'Email unavailable.'], 503);
        }

        return $this->answer(['nonce' => $nonce]);
    }

    private function address(string $email): string
    {
        return strtolower(trim($email));
    }

    private function answer(array $payload): JsonResponse
    {
        return response()->json($payload)->header('Cache-Control', 'no-store');
    }
}
