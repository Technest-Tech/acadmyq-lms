<?php

declare(strict_types=1);

use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    $this->admin = $this->makeUser(null, 'SUPER_ADMIN');
});

it('automation overview reports toggles + has_token without leaking the token', function () {
    $academyId = $this->createAcademy();
    $this->asAcademy($academyId);
    DB::table('academy_automation_settings')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $academyId,
        'wasender_token' => Crypt::encryptString('secret-token-xyz'),
        'type1_billing_enabled' => true,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    Sanctum::actingAs($this->admin);
    $res = $this->getJson('/api/admin/automation')->assertOk();

    $row = collect($res->json('academies'))->firstWhere('academy_id', $academyId);
    expect($row['has_token'])->toBeTrue();
    expect($row['type1_billing_enabled'])->toBeTrue();
    expect(json_encode($res->json()))->not->toContain('secret-token-xyz');
});

it('forbids a non-admin from the automation overview', function () {
    $academyId = $this->createAcademy();
    $owner = $this->makeUser($academyId, 'ACADEMY_OWNER');

    Sanctum::actingAs($owner);
    $this->getJson('/api/admin/automation')->assertForbidden();
});

/** One gateway send-log row for the academy currently in context. */
function sendLogRow(string $academyId, string $msgId, array $over = []): void
{
    DB::table('automation_send_log')->insert($over + [
        'id' => (string) Str::uuid(), 'academy_id' => $academyId, 'automation_type' => 'TYPE2_LESSON',
        'transport' => 'WASENDER', 'recipient_kind' => 'GUARDIAN', 'recipient_phone' => '+201000000001',
        'status' => 'SENT', 'provider_message_id' => $msgId,
        // Database time, not a Carbon bind: a naive timestamp lands hours off on Postgres.
        'created_at' => DB::raw("now() - interval '3 hours'"), 'updated_at' => DB::raw('now()'),
    ]);
}

it('stamps a send-log row when the gateway says the message arrived and was read', function () {
    config()->set('services.whatsapp_gateway.webhook_secret', 'webhook-secret-for-tests');
    $academyId = $this->createAcademy();
    $this->asAcademy($academyId);
    sendLogRow($academyId, 'MSG-A');
    sendLogRow($academyId, 'MSG-B');
    $this->clearTenantContext();

    $status = function (string $msgId, string $status) use ($academyId) {
        $body = json_encode(['event' => 'message.status', 'academyId' => $academyId, 'sessionId' => 's1', 'data' => ['msgId' => $msgId, 'status' => $status]]);
        $this->call('POST', '/api/internal/wa/webhook', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_WA_SIGNATURE' => 'sha256='.hash_hmac('sha256', $body, 'webhook-secret-for-tests'),
        ], $body)->assertOk();
    };

    $status('MSG-A', 'sent');
    $this->asAcademy($academyId);
    expect(DB::table('automation_send_log')->where('provider_message_id', 'MSG-A')->value('delivered_at'))->toBeNull();
    $this->clearTenantContext();

    $status('MSG-A', 'delivered');
    $this->asAcademy($academyId);
    $a = DB::table('automation_send_log')->where('provider_message_id', 'MSG-A')->first();
    expect($a->delivered_at)->not->toBeNull()->and($a->read_at)->toBeNull()->and($a->status)->toBe('SENT');
    expect(DB::table('automation_send_log')->where('provider_message_id', 'MSG-B')->value('delivered_at'))->toBeNull();
    $this->clearTenantContext();

    // A read with no delivery receipt before it still proves the message arrived.
    $status('MSG-B', 'read');
    $this->asAcademy($academyId);
    $b = DB::table('automation_send_log')->where('provider_message_id', 'MSG-B')->first();
    expect($b->delivered_at)->not->toBeNull()->and($b->read_at)->not->toBeNull();
});

it('reports how many of an academy\'s tracked messages arrived', function () {
    $academyId = $this->createAcademy();
    $this->asAcademy($academyId);
    sendLogRow($academyId, 'M1', ['delivered_at' => DB::raw('now()')]);
    sendLogRow($academyId, 'M2', ['delivered_at' => DB::raw('now()'), 'read_at' => DB::raw('now()')]);
    sendLogRow($academyId, 'M3');                                              // left, never arrived
    sendLogRow($academyId, 'M4', ['delivery_tracked' => false]);               // sent before receipts were recorded
    sendLogRow($academyId, 'M5', ['created_at' => DB::raw("now() - interval '5 minutes'")]);      // too fresh to judge
    sendLogRow($academyId, 'M6', ['created_at' => DB::raw("now() - interval '9 days'")]);         // outside the week
    sendLogRow($academyId, 'M7', ['status' => 'FAILED']);                      // never left
    sendLogRow($academyId, 'M8', ['transport' => 'DEEPLINK', 'provider_message_id' => null]);
    $this->clearTenantContext();

    Sanctum::actingAs($this->admin);
    $row = collect($this->getJson('/api/admin/automation')->assertOk()->json('academies'))->firstWhere('academy_id', $academyId);

    expect($row['tracked_count'])->toBe(3)->and($row['delivered_count'])->toBe(2);
});
