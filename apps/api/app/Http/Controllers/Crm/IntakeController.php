<?php

declare(strict_types=1);

namespace App\Http\Controllers\Crm;

use App\Http\Controllers\Controller;
use App\Support\Audit;
use App\Support\LeadTimeline;
use App\Support\LeadWork;
use App\Support\Phone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * POST /api/crm/v1/leads — a lead sent in by the academy's own site (docs/crm-api), with an API key.
 * The `wa.apikey:crm` middleware has already tied the request to one academy and opened its
 * transaction.
 *
 * The lead lands in the follow-up queue as "new, answer now", filed under the section its language
 * names. Everything the site knows about it (campaign, ad, country, page, device, the form's
 * answers) is kept as sent in `crm_leads.intake` and shown on the lead's page.
 *
 * Sent twice, it is added once: `ref` is the sender's own id for the lead. A number the desk already
 * has is not a second lead either — the new request is written on the existing one, which comes
 * back to the top of the queue.
 */
final class IntakeController extends Controller
{
    /** What the site may tell us about where a lead came from; anything else is dropped. */
    private const KEPT = [
        'for_whom', 'age', 'program', 'slots', 'teacher_pref', 'lang', 'page', 'channel', 'source', 'medium',
        'campaign', 'ad', 'ref_host', 'entry_path', 'country', 'region', 'city', 'device', 'browser', 'os', 'details',
    ];

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'ref' => ['required', 'string', 'max:120'],
            'name' => ['required', 'string', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'],
            'department' => ['nullable', 'string', 'max:40'],
            'created_at' => ['nullable', 'date'],
            'student_name' => ['nullable', 'string', 'max:255'],
            ...array_fill_keys(self::KEPT, ['nullable', 'string', 'max:2000']),
        ]);
        $academyId = (string) $request->attributes->get('wa_academy_id');

        // The same lead sent again (a retry, a re-sync) is the lead we already have.
        DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$academyId.':crm-ref:'.$data['ref']]);
        $known = DB::table('crm_leads')->where('academy_id', $academyId)->where('ext_ref', $data['ref'])->value('id');
        if ($known !== null) {
            return response()->json(['id' => $known, 'result' => 'exists']);
        }

        try {
            $phone = Phone::normalize($data['phone'] ?? null, 'phone');
        } catch (ValidationException) {
            $phone = null; // kept as typed in `intake`, so the desk can still read it
        }
        $intake = array_filter(
            array_intersect_key($data, array_flip(self::KEPT)) + ['phone_as_sent' => $phone === null ? ($data['phone'] ?? null) : null, 'received_at' => $data['created_at'] ?? null],
            fn ($v): bool => $v !== null && $v !== '',
        );
        $department = $this->department($academyId, $data);
        $clock = Carbon::now((string) (DB::table('academies')->where('id', $academyId)->value('timezone') ?? 'UTC'));
        $task = LeadWork::schedule('REPLY', $clock);

        if ($phone !== null) {
            DB::select('select pg_advisory_xact_lock(hashtextextended(?, 0))', [$academyId.':crm:'.$phone]);
            $same = DB::table('crm_leads')->where('academy_id', $academyId)->whereNull('deleted_at')
                ->where('whatsapp_phone', $phone)->lockForUpdate()->first();
            if ($same !== null) {
                return response()->json(['id' => $same->id, 'result' => $this->again($same, $data, $intake, $task)]);
            }
        }

        $leadId = (string) Str::uuid();
        $age = isset($data['age']) && preg_match('/^\s*(\d{1,3})\s*$/', $data['age'], $m) === 1 && (int) $m[1] >= 1 && (int) $m[1] <= 120 ? (int) $m[1] : null;
        DB::table('crm_leads')->insert([
            'id' => $leadId,
            'academy_id' => $academyId,
            'full_name' => trim($data['name']),
            'whatsapp_phone' => $phone,
            'prospect_name' => isset($data['student_name']) && trim($data['student_name']) !== '' ? trim($data['student_name']) : null,
            'prospect_age' => $age,
            'source' => $this->source($data),
            'interested_in' => isset($data['program']) ? mb_substr($data['program'], 0, 255) : null,
            'department' => $department,
            'intake' => json_encode($intake),
            'ext_ref' => $data['ref'],
            ...$task,
        ]);
        LeadTimeline::log($academyId, $leadId, LeadTimeline::CREATED, null, $task + ['event' => 'INTAKE', 'campaign' => $data['campaign'] ?? null]);
        Audit::log('crm_lead.intake', 'crm_lead', $leadId, $academyId, null, 'API_CLIENT', after: [
            'full_name' => $data['name'], 'ref' => $data['ref'], 'department' => $department,
        ]);

        return response()->json(['id' => $leadId, 'result' => 'created'], 201);
    }

    /**
     * A person the desk already has asked again. The request is written on their timeline and they
     * come back as "answer now" — unless they are already a student, or a payment is being chased.
     *
     * @param  array<string,mixed>  $data
     * @param  array<string,mixed>  $intake
     * @param  array<string,mixed>  $task
     */
    private function again(object $lead, array $data, array $intake, array $task): string
    {
        $summary = collect(['program', 'campaign', 'ad', 'slots', 'details'])
            ->map(fn (string $k): ?string => isset($intake[$k]) ? $intake[$k] : null)->filter()->implode(' · ');
        LeadTimeline::log((string) $lead->academy_id, (string) $lead->id, LeadTimeline::NOTE,
            mb_substr('طلب جديد من الموقع'.($summary !== '' ? ': '.$summary : ''), 0, 2000), ['event' => 'INTAKE_AGAIN', 'ref' => $data['ref']]);

        if ($lead->converted_student_id !== null || $lead->payment_state !== null) {
            return 'noted';
        }
        $changes = $task + ['no_reply' => false, 'intake' => json_encode($intake + (array) json_decode((string) ($lead->intake ?? '{}'), true))];
        if ($lead->status === 'LOST') {
            $changes += ['status' => 'NEW', 'lost_reason' => null];
        }
        DB::table('crm_leads')->where('id', $lead->id)->update($changes + ['updated_at' => now(), 'work_version' => $lead->work_version + 1]);

        return 'reopened';
    }

    /**
     * The section a lead is filed under: the one named, or the one whose code is the lead's language
     * ("fr", "en"). A code the academy does not have files it under nothing, where everybody sees it.
     *
     * @param  array<string,mixed>  $data
     */
    private function department(string $academyId, array $data): ?string
    {
        $codes = array_column(LeadWork::departments($academyId), 'code');
        foreach ([$data['department'] ?? null, $data['lang'] ?? null] as $asked) {
            $asked = $asked === null ? '' : strtolower(trim($asked));
            if ($asked !== '' && in_array($asked, $codes, true)) {
                return $asked;
            }
        }

        return null;
    }

    /** @param array<string,mixed> $data */
    private function source(array $data): string
    {
        $from = strtolower(($data['source'] ?? '').' '.($data['channel'] ?? '').' '.($data['ref_host'] ?? ''));

        return match (true) {
            str_contains($from, 'instagram') => 'INSTAGRAM',
            str_contains($from, 'facebook') || str_contains($from, 'meta') => 'FACEBOOK',
            str_contains($from, 'whatsapp') => 'WHATSAPP',
            default => 'WEBSITE',
        };
    }
}
