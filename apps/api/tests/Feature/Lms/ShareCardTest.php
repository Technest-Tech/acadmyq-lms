<?php

declare(strict_types=1);

use App\Support\CustomDomain;
use Database\Seeders\DemoAcademySeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\Concerns\CreatesAuthUsers;
use Tests\Concerns\CreatesTenantData;
use Tests\Concerns\InteractsWithTenancy;

uses(RefreshDatabase::class, InteractsWithTenancy::class, CreatesTenantData::class, CreatesAuthUsers::class);

/**
 * The picture and address a chat app shows when somebody sends a course or a book (docs/lms/v1 V1-10).
 *
 * The cover a page paints is a signed URL that dies in hours, and a preview is fetched whenever the
 * link is opened, days later. So the card gets its own address: no signature, no expiry, and only for
 * something already on the site.
 */
beforeEach(function () {
    $this->seed(DemoAcademySeeder::class);
    $this->clearTenantContext();
    Storage::fake('local');
    config(['lms.media.disk' => 'local']);

    $this->academy = $this->createAcademy(modules: ['LMS'], overrides: [
        'name' => 'Noor Academy',
        'client_type' => 'LMS',
        'subdomain' => 'noor-share',
    ]);
    $this->key = "lms/{$this->academy}/".Str::uuid().'/source.jpg';
    Storage::disk('local')->put($this->key, shareJpeg(1600, 900));
});

function shareJpeg(int $w, int $h): string
{
    $image = imagecreatetruecolor($w, $h);
    imagefill($image, 0, 0, (int) imagecolorallocate($image, 25, 88, 237));
    ob_start();
    imagejpeg($image);

    return (string) ob_get_clean();
}

function shareCourse(string $academyId, array $overrides = []): string
{
    $id = (string) Str::uuid();
    test()->enterAcademyAsSuperAdmin($academyId);
    DB::table('courses')->insert(array_merge([
        'id' => $id, 'academy_id' => $academyId, 'title' => 'Photography', 'slug' => 'photography',
        'status' => 'PUBLISHED', 'published_at' => now(), 'price_minor' => 40000,
    ], $overrides));
    test()->clearTenantContext();

    return $id;
}

function shareBook(string $academyId, array $overrides = []): string
{
    $id = (string) Str::uuid();
    test()->enterAcademyAsSuperAdmin($academyId);
    DB::table('digital_products')->insert(array_merge([
        'id' => $id, 'academy_id' => $academyId, 'title' => 'Light', 'slug' => 'light',
        'status' => 'PUBLISHED', 'published_at' => now(), 'price_minor' => 9000,
    ], $overrides));
    test()->clearTenantContext();

    return $id;
}

/** The share picture the public course page answers with, as a path this test client can open. */
function sharePathOf(?string $url): string
{
    expect($url)->toBeString();

    return (string) parse_url((string) $url, PHP_URL_PATH);
}

it('gives an uploaded course cover an address without a signature or an end date', function () {
    shareCourse($this->academy, ['cover_image_path' => $this->key]);

    $course = $this->withHeaders(['X-Academy' => 'noor-share'])
        ->getJson('/api/learn/courses/photography')->assertOk()->json('course');

    expect($course['cover_image_path'])->toContain('signature=')
        ->and($course['share_image_url'])->not->toContain('signature')->not->toContain('expires');

    // Opened a month later by a chat app, which sends no header of ours.
    $this->travel(30)->days();
    $image = $this->flushHeaders()->get(sharePathOf($course['share_image_url']))->assertOk();
    expect($image->headers->get('Content-Type'))->toBe('image/jpeg');

    $size = getimagesizefromstring((string) $image->getContent());
    expect([$size[0], $size[1]])->toBe([1200, 630]);
});

it('gives a book its own share picture, the whole upright cover inside it', function () {
    Storage::disk('local')->put($this->key, shareJpeg(900, 1200));
    shareBook($this->academy, ['cover_image_path' => $this->key]);

    $url = $this->withHeaders(['X-Academy' => 'noor-share'])
        ->getJson('/api/learn/products/light')->assertOk()->json('product.share_image_url');

    $image = $this->flushHeaders()->get(sharePathOf($url))->assertOk();
    $drawn = imagecreatefromstring((string) $image->getContent());
    expect([imagesx($drawn), imagesy($drawn)])->toBe([1200, 630]);
    // White at both sides: the cover is fitted, not cut to the wide shape.
    expect(imagecolorat($drawn, 5, 300) & 0xFF)->toBeGreaterThan(245)
        ->and((imagecolorat($drawn, 5, 300) >> 16) & 0xFF)->toBeGreaterThan(245)
        ->and((imagecolorat($drawn, 600, 300) >> 16) & 0xFF)->toBeLessThan(60);
});

it('passes a pasted cover address through, and says null for no cover', function () {
    shareCourse($this->academy, ['cover_image_path' => 'https://cdn.example.com/cover.jpg']);
    shareCourse($this->academy, ['slug' => 'bare', 'cover_image_path' => null]);

    $this->withHeaders(['X-Academy' => 'noor-share']);
    $this->getJson('/api/learn/courses/photography')->assertJsonPath('course.share_image_url', 'https://cdn.example.com/cover.jpg');
    $this->getJson('/api/learn/courses/bare')->assertJsonPath('course.share_image_url', null);
});

it('answers 404 for a draft, a deleted item, a closed site and another academy', function () {
    $draft = shareCourse($this->academy, ['slug' => 'draft', 'status' => 'DRAFT', 'cover_image_path' => $this->key]);
    $gone = shareCourse($this->academy, ['slug' => 'gone', 'deleted_at' => now(), 'cover_image_path' => $this->key]);
    $live = shareCourse($this->academy, ['cover_image_path' => $this->key]);
    $other = $this->createAcademy(modules: ['LMS'], overrides: ['client_type' => 'LMS', 'subdomain' => 'other-share']);

    $this->get("/api/learn-share/{$this->academy}/course/{$live}.jpg")->assertOk();
    $this->get("/api/learn-share/{$this->academy}/course/{$draft}.jpg")->assertNotFound();
    $this->get("/api/learn-share/{$this->academy}/course/{$gone}.jpg")->assertNotFound();
    $this->get("/api/learn-share/{$this->academy}/book/{$live}.jpg")->assertNotFound();
    $this->get("/api/learn-share/{$other}/course/{$live}.jpg")->assertNotFound();

    // Switched off on purpose by the platform: the site is gone, and so are its pictures.
    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('academies')->where('id', $this->academy)->update(['status' => 'SUSPENDED', 'suspension_kind' => 'ADMIN']);
    $this->clearTenantContext();
    $this->get("/api/learn-share/{$this->academy}/course/{$live}.jpg")->assertNotFound();
});

it('names the address the trainer bought as the address of the site', function () {
    config([
        'custom_domains.enabled' => true,
        'lms.site.root_domain' => 'acadmyq.com',
        'lms.site.scheme' => 'https',
    ]);
    CustomDomain::forget();
    $url = fn () => $this->withHeaders(['X-Academy' => 'noor-share'])->getJson('/api/learn/site')->json('academy.url');
    expect($url())->toBe('https://noor-share.acadmyq.com');

    $this->enterAcademyAsSuperAdmin($this->academy);
    DB::table('academy_domains')->insert([
        'id' => (string) Str::uuid(), 'academy_id' => $this->academy, 'host' => 'courses.noor.edu',
        'kind' => 'LMS', 'status' => 'LIVE', 'created_at' => now(), 'updated_at' => now(),
    ]);
    $this->clearTenantContext();

    expect($url())->toBe('https://courses.noor.edu');
});
