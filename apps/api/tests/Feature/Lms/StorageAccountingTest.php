<?php

declare(strict_types=1);

use App\Jobs\TranscodeMediaJob;
use App\Services\ModuleBilling;
use App\Support\ClientAttention;
use App\Support\Lms\FfmpegHlsTranscoder;
use App\Support\Lms\HlsTranscoder;
use App\Support\Lms\TranscodeResult;
use App\Support\LmsMedia;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Symfony\Component\Process\Process;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * V1-06 — storage that is counted truthfully (docs/lms/14 R6, acceptance A09 and A11).
 *
 * The two cases the independent review reproduced on 829cad4 (docs/lms/v1/REVIEW-829cad4.md) are
 * the first two tests here:
 *
 *   1. a finished HLS ladder bigger than its source was written READY over the cap, and nobody was
 *      told — the settlement now measures the final size against the cap and reports the overage;
 *   2. a reservation nobody ever uploaded to stayed counted for ever and refused the next upload —
 *      a reservation now holds its bytes only for as long as its upload link is alive.
 *
 * Same harness as the other media suites: a `local` media disk and a fake {@see HlsTranscoder}; one
 * test runs the real ffmpeg and is skipped where ffmpeg is absent. The cleanup command has its own
 * file (StorageSweepTest).
 */
const V6_GIB = 1073741824;

beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();

    Storage::fake('lms_media');
    config([
        'lms.media.disk' => 'lms_media',
        'filesystems.disks.lms_media.driver' => 'local',
        'lms.media.transcode' => true,
        'lms.media.upload_ttl_minutes' => 60,
    ]);

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'client_type' => 'LMS', 'name' => 'Course Co', 'subdomain' => 'vodsite',
    ]);
    $this->owner = $this->makeUser($this->academy, 'ACADEMY_OWNER');
});

/** Cap the academy's LMS storage the way a Super Admin does. */
function v6Cap(string $academyId, int $gb): void
{
    test()->enterAcademyAsSuperAdmin($academyId);
    app(ModuleBilling::class)->setLimitOverrides($academyId, 'LMS', ['maxStorageGb' => $gb]);
    test()->clearTenantContext();
}

/** Media the academy already holds: one READY row of $bytes (what the reviewer used to fill the cap). */
function v6Filler(string $academyId, int $bytes): string
{
    $id = (string) Str::uuid();
    test()->asAcademy($academyId);
    DB::table('media_assets')->insert([
        'id' => $id, 'academy_id' => $academyId, 'kind' => 'VIDEO', 'status' => 'READY',
        'storage_key' => "lms/{$academyId}/{$id}/source.mp4", 'playback_path' => "lms/{$academyId}/{$id}/source.mp4",
        'size_bytes' => $bytes,
    ]);
    test()->clearTenantContext();

    return $id;
}

function v6Reserve(int $bytes, string $kind = 'VIDEO'): TestResponse
{
    return test()->postJson('/api/courses/media/upload-url', [
        'filename' => $kind === 'VIDEO' ? 'lesson.mp4' : 'cover.jpg',
        'content_type' => $kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg',
        'kind' => $kind,
        'size_bytes' => $bytes,
    ]);
}

/** Reserve a VIDEO, land $bytes of source and confirm: PROCESSING, its job held by Queue::fake. */
function v6ProcessingVideo(string $academyId, string $body): string
{
    $assetId = v6Reserve(strlen($body))->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$academyId}/{$assetId}/source.mp4", $body);
    test()->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()->assertJsonPath('status', 'PROCESSING');

    return $assetId;
}

/** A fake transcoder whose one segment weighs $segmentBytes — a ladder bigger than its source. */
function v6Transcoder(int $segmentBytes): HlsTranscoder
{
    return new class($segmentBytes) implements HlsTranscoder
    {
        public function __construct(private int $segmentBytes) {}

        public function transcode(string $sourcePath, string $outDir): TranscodeResult
        {
            file_put_contents("{$outDir}/master.m3u8", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nv0.m3u8\n");
            file_put_contents("{$outDir}/v0.m3u8", "#EXTM3U\n#EXTINF:6.000,\nv0_000.ts\n#EXT-X-ENDLIST\n");
            file_put_contents("{$outDir}/v0_000.ts", str_repeat('s', $this->segmentBytes));

            return new TranscodeResult('master.m3u8', 6);
        }
    };
}

function v6LadderBytes(string $academyId, string $assetId): int
{
    $disk = Storage::disk('lms_media');

    return (int) collect($disk->allFiles("lms/{$academyId}/{$assetId}/hls"))->sum(fn (string $f) => $disk->size($f));
}

function v6HasFfmpeg(): bool
{
    foreach (['ffmpeg', 'ffprobe'] as $bin) {
        $probe = new Process([$bin, '-version']);
        try {
            $probe->run();
        } catch (Throwable) {
            return false;
        }
        if (! $probe->isSuccessful()) {
            return false;
        }
    }

    return true;
}

// ── 1. the final size after HLS ───────────────────────────────────────────────
it('settles a ladder bigger than the room left: the video works, and the overage is counted and reported', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // The academy's media leaves exactly the source's size free, so the upload is admitted.
    $source = str_repeat('x', 4096);
    v6Filler($this->academy, V6_GIB - strlen($source));
    $assetId = v6ProcessingVideo($this->academy, $source);

    (new TranscodeMediaJob($assetId, $this->academy))->handle(v6Transcoder(3 * strlen($source)));

    // The video the trainer uploaded is finished and playable; the source went only after READY.
    $ladder = v6LadderBytes($this->academy, $assetId);
    expect($ladder)->toBeGreaterThan(strlen($source));
    $this->asAcademy($this->academy);
    $row = DB::table('media_assets')->where('id', $assetId)->first();
    expect($row->status)->toBe('READY')
        ->and((int) $row->size_bytes)->toBe($ladder)
        ->and(Storage::disk('lms_media')->exists((string) $row->hls_manifest_key))->toBeTrue()
        ->and(Storage::disk('lms_media')->exists("lms/{$this->academy}/{$assetId}/source.mp4"))->toBeFalse();

    // The count is the truth — over the cap by exactly what the ladder added — and it is said.
    $over = $ladder - strlen($source);
    $usage = LmsMedia::usage($this->academy);
    expect($usage['used_bytes'])->toBe(V6_GIB + $over)
        ->and($usage['limit_bytes'])->toBe(V6_GIB)
        ->and($usage['over_bytes'])->toBe($over)
        ->and($usage['state'])->toBe('full');

    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('storage.used_bytes', V6_GIB + $over)
        ->assertJsonPath('storage.limit_bytes', V6_GIB)
        ->assertJsonPath('storage.over_bytes', $over)
        ->assertJsonPath('storage.state', 'full');

    // It is on the record, against the asset that caused it.
    $this->enterAcademyAsSuperAdmin($this->academy);
    $audit = DB::table('audit_log')->where('action', 'lms_media.over_cap')->where('entity_id', $assetId)->first();
    expect($audit)->not->toBeNull()
        ->and(json_decode((string) $audit->after, true))->toMatchArray(['over_bytes' => $over, 'limit_bytes' => V6_GIB]);

    // Nothing more is admitted until space is freed or the cap is raised — and nothing was deleted.
    v6Reserve(1)->assertStatus(402)->assertJsonPath('code', 'storage_limit_reached');
    $this->asAcademy($this->academy);
    expect(DB::table('media_assets')->count())->toBe(2);
});

it('says nothing about an overage when the finished ladder fits', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);
    Queue::fake();

    $assetId = v6ProcessingVideo($this->academy, str_repeat('x', 4096));
    (new TranscodeMediaJob($assetId, $this->academy))->handle(v6Transcoder(8192));

    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('storage.state', 'ok')
        ->assertJsonPath('storage.over_bytes', 0);
    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('audit_log')->where('action', 'lms_media.over_cap')->exists())->toBeFalse();
});

it('reports the overage of a real ffmpeg ladder that outgrew its source', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);
    Queue::fake();

    // The clip of the review: three seconds of 720p at a starved bitrate, no audio. The ladder's
    // fixed bitrates make it several times bigger than this source.
    $work = sys_get_temp_dir().'/lms-v6-overage-'.uniqid();
    mkdir($work, 0775, true);
    try {
        (new Process([
            'ffmpeg', '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24',
            '-t', '3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '36', '-an', "{$work}/clip.mp4",
        ]))->mustRun();
        $source = (string) file_get_contents("{$work}/clip.mp4");
    } finally {
        @unlink("{$work}/clip.mp4");
        @rmdir($work);
    }

    v6Filler($this->academy, V6_GIB - strlen($source));
    $assetId = v6ProcessingVideo($this->academy, $source);
    (new TranscodeMediaJob($assetId, $this->academy))->handle(new FfmpegHlsTranscoder);

    $ladder = v6LadderBytes($this->academy, $assetId);
    if ($ladder <= strlen($source)) {
        $this->markTestSkipped("This ffmpeg build made a ladder ({$ladder} B) no bigger than the source (".strlen($source).' B).');
    }

    $this->asAcademy($this->academy);
    expect(DB::table('media_assets')->where('id', $assetId)->value('status'))->toBe('READY');
    $usage = LmsMedia::usage($this->academy);
    expect($usage['over_bytes'])->toBe($ladder - strlen($source))
        ->and($usage['state'])->toBe('full');
    $this->enterAcademyAsSuperAdmin($this->academy);
    expect(DB::table('audit_log')->where('action', 'lms_media.over_cap')->where('entity_id', $assetId)->exists())->toBeTrue();
})->skip(fn () => ! v6HasFfmpeg(), 'ffmpeg / ffprobe are not installed on this machine');

// ── 2. reservations that age out ──────────────────────────────────────────────
it('stops counting a reservation nobody uploaded to once its upload link has expired', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);

    // The whole gigabyte is reserved and not one byte is uploaded.
    $abandoned = v6Reserve(V6_GIB)->assertCreated()->json('mediaAssetId');

    // While the link is alive the room really is promised to that upload.
    $this->travel(30)->minutes();
    v6Reserve(4096)->assertStatus(402)->assertJsonPath('code', 'storage_limit_reached');
    $this->getJson('/api/courses/dashboard')->assertJsonPath('storage.used_bytes', V6_GIB);

    // A day later the link is long dead: the reservation holds nothing.
    $this->travel(1)->days();
    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('storage.used_bytes', 0)
        ->assertJsonPath('storage.state', 'ok');
    v6Reserve(4096)->assertCreated();

    // The row itself is untouched here: removing it is the cleanup command's job, after its grace.
    $this->getJson("/api/courses/media/{$abandoned}")->assertOk()->assertJsonPath('status', 'PENDING');
});

it('holds a reservation for exactly as long as the configured upload link lives', function () {
    config(['lms.media.upload_ttl_minutes' => 15]);
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);
    v6Reserve(V6_GIB)->assertCreated();

    expect(LmsMedia::reservationSeconds())->toBe(900);
    $this->travel(14)->minutes();
    v6Reserve(4096)->assertStatus(402);
    $this->travel(2)->minutes();
    v6Reserve(4096)->assertCreated();
});

it('stops counting an upload that never arrived as soon as the trainer is told so', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);

    $assetId = v6Reserve(V6_GIB)->assertCreated()->json('mediaAssetId');
    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertStatus(422)->assertJsonValidationErrors('upload');

    // FAILED with nothing in storage: it weighs nothing, link alive or not.
    $this->getJson("/api/courses/media/{$assetId}")->assertOk()
        ->assertJsonPath('status', 'FAILED')->assertJsonPath('size_bytes', 0);
    v6Reserve(4096)->assertCreated();
});

// ── 3. an upload that lands on a reservation that has lapsed ──────────────────
it('accepts a late confirm when the file is there and still fits, and counts its real size', function () {
    config(['lms.media.transcode' => false]);
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);

    $assetId = v6Reserve(4096)->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$this->academy}/{$assetId}/source.mp4", str_repeat('x', 4096));

    // The browser slept: the confirm comes hours after the link died. The bytes were never counted
    // as a live reservation any more, so the cap is checked again, against the file's real size.
    $this->travel(5)->hours();
    $this->getJson('/api/courses/dashboard')->assertJsonPath('storage.used_bytes', 0);
    $this->postJson("/api/courses/media/{$assetId}/uploaded")->assertOk()
        ->assertJsonPath('status', 'READY')->assertJsonPath('size_bytes', 4096);
    $this->getJson('/api/courses/dashboard')->assertJsonPath('storage.used_bytes', 4096);
});

it('refuses a late confirm when the room was given to someone else, and keeps it out of the count', function () {
    config(['lms.media.transcode' => false]);
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);

    $late = v6Reserve(V6_GIB)->assertCreated()->json('mediaAssetId');
    Storage::disk('lms_media')->put("lms/{$this->academy}/{$late}/source.mp4", str_repeat('x', 4096));

    // The reservation lapsed, and the space it no longer holds was used.
    $this->travel(2)->hours();
    v6Filler($this->academy, V6_GIB - 100);

    $this->postJson("/api/courses/media/{$late}/uploaded")
        ->assertStatus(402)->assertJsonPath('code', 'storage_limit_reached');

    // Still a lapsed reservation: not READY, not counted. The stored file is the cleanup's to remove.
    $this->getJson("/api/courses/media/{$late}")->assertOk()->assertJsonPath('status', 'PENDING');
    $this->getJson('/api/courses/dashboard')->assertJsonPath('storage.used_bytes', V6_GIB - 100);
});

// ── 4. the warning before the limit ───────────────────────────────────────────
it('describes usage as ok, near from 80 percent, and full at the cap', function () {
    expect(LmsMedia::describe(0, null))->toMatchArray(['state' => 'ok', 'percent' => null, 'over_bytes' => 0, 'limit_bytes' => null])
        ->and(LmsMedia::describe(5 * V6_GIB, null)['state'])->toBe('ok')              // uncapped is never "near"
        ->and(LmsMedia::describe(799, 1000))->toMatchArray(['state' => 'ok', 'percent' => 79])
        ->and(LmsMedia::describe(800, 1000))->toMatchArray(['state' => 'near', 'percent' => 80])
        ->and(LmsMedia::describe(999, 1000))->toMatchArray(['state' => 'near', 'percent' => 99, 'over_bytes' => 0])
        ->and(LmsMedia::describe(1000, 1000))->toMatchArray(['state' => 'full', 'percent' => 100, 'over_bytes' => 0])
        ->and(LmsMedia::describe(1500, 1000))->toMatchArray(['state' => 'full', 'percent' => 150, 'over_bytes' => 500])
        ->and(LmsMedia::describe(0, 0))->toMatchArray(['state' => 'full', 'percent' => null])
        ->and(LmsMedia::NEAR_PERCENT)->toBe(80);
});

it('warns the trainer on the dashboard when the academy is close to its cap', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);

    v6Filler($this->academy, intdiv(V6_GIB, 2));
    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('storage.state', 'ok')->assertJsonPath('storage.percent', 50)
        ->assertJsonPath('storage.near_percent', 80);

    v6Filler($this->academy, intdiv(V6_GIB, 100) * 35 + 100);
    $this->getJson('/api/courses/dashboard')->assertOk()
        ->assertJsonPath('storage.state', 'near')->assertJsonPath('storage.percent', 85)
        ->assertJsonPath('storage.over_bytes', 0);
});

it('shows the Super Admin a client\'s true usage against its cap, and who is near or over on the roster', function () {
    v6Cap($this->academy, 1);
    Sanctum::actingAs($this->owner);
    $used = intdiv(V6_GIB, 100) * 90 + 100;
    v6Filler($this->academy, $used);
    // A dead reservation must not inflate what the Super Admin reads either.
    v6Reserve(intdiv(V6_GIB, 100) * 5)->assertCreated();
    $this->travel(2)->hours();

    $over = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'name' => 'Over Co']);
    v6Cap($over, 1);
    v6Filler($over, V6_GIB + 500);
    $roomy = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'name' => 'Roomy Co']);
    v6Filler($roomy, 4096);   // no cap at all

    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->clearTenantContext();

    $this->getJson("/api/admin/lms/academies/{$this->academy}")->assertOk()
        ->assertJsonPath('stats.storage_bytes', $used)
        ->assertJsonPath('storage.limit_bytes', V6_GIB)
        ->assertJsonPath('storage.state', 'near')
        ->assertJsonPath('storage.percent', 90);
    $this->getJson("/api/admin/lms/academies/{$over}")->assertOk()
        ->assertJsonPath('storage.state', 'full')->assertJsonPath('storage.over_bytes', 500);

    $res = $this->getJson('/api/admin/lms/usage')->assertOk();
    $rows = collect($res->json('academies'))->keyBy('academy_id');
    expect($rows[$this->academy]['storage_bytes'])->toBe($used)
        ->and($rows[$this->academy]['storage_state'])->toBe('near')
        ->and($rows[$this->academy]['storage_limit_bytes'])->toBe(V6_GIB)
        ->and($rows[$over]['storage_state'])->toBe('full')
        ->and($rows[$over]['storage_over_bytes'])->toBe(500)
        ->and($rows[$roomy]['storage_state'])->toBe('ok')
        ->and($rows[$roomy]['storage_limit_bytes'])->toBeNull()
        ->and($res->json('totals.storage_near'))->toBe(1)
        ->and($res->json('totals.storage_full'))->toBe(1);
});

it('puts a client that is near or over its storage in the Super Admin\'s needs-attention list', function () {
    $now = Carbon::parse('2026-11-15T12:00:00+00:00');
    $row = [
        'id' => 'a1', 'name' => 'Course Co', 'client_type' => 'LMS', 'status' => 'ACTIVE',
        'created_at' => '2026-01-01T00:00:00+00:00', 'modules' => ['LMS'], 'trial_end' => null,
    ];
    $codes = fn (array $storage): array => collect(ClientAttention::items($row + ['lms_storage' => $storage], null, $now))
        ->mapWithKeys(fn (array $i) => [$i['code'] => [$i['severity'], $i['params']]])->all();

    expect($codes(LmsMedia::describe(100, 1000)))->toBe([])
        ->and($codes(LmsMedia::describe(100, null)))->toBe([])
        ->and($codes(LmsMedia::describe(850, 1000)))->toBe([
            'storage_near' => ['WARN', ['percent' => 85, 'used_bytes' => 850, 'limit_bytes' => 1000]],
        ])
        ->and($codes(LmsMedia::describe(1200, 1000)))->toBe([
            'storage_full' => ['CRIT', ['percent' => 120, 'used_bytes' => 1200, 'limit_bytes' => 1000, 'over_bytes' => 200]],
        ]);

    // And end to end: the endpoint finds the academy by itself.
    v6Cap($this->academy, 1);
    v6Filler($this->academy, V6_GIB + 10);
    Sanctum::actingAs($this->makeUser(null, 'SUPER_ADMIN'));
    $this->clearTenantContext();

    $client = collect($this->getJson('/api/admin/system/attention')->assertOk()->json('clients'))
        ->firstWhere('id', $this->academy);
    expect($client)->not->toBeNull()
        ->and(collect($client['items'])->pluck('code')->all())->toContain('storage_full');
});
