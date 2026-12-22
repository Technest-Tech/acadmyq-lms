<?php

declare(strict_types=1);

namespace App\Support\Lms;

use App\Support\BrandShareImage;
use App\Support\LmsMedia;
use Illuminate\Support\Facades\Storage;

/**
 * The picture a chat app shows beside a course or a book somebody sends (docs/lms/v1 V1-10).
 *
 * The cover a page paints is a signed URL that dies within hours ({@see LmsMedia::coverUrl}), while a
 * preview is fetched whenever the link is opened, by a machine that keeps the address. So an uploaded
 * cover gets a second, permanent address, drawn small enough for WhatsApp to accept: it skips heavy
 * pictures, and a trainer's upload can be several megabytes.
 */
final class ShareCover
{
    public const KINDS = ['course' => 'courses', 'book' => 'digital_products'];

    private const WIDTH = 1200;

    private const HEIGHT = 630;

    /** Above this a photo-sized upload costs too much memory to open ({@see BrandShareImage}). */
    private const MAX_PIXELS = 24_000_000;

    /**
     * The share picture for a stored cover: our permanent address for an upload, the address itself for
     * a pasted one, null with no cover (the card then falls back to the site's own picture).
     *
     * `v` changes with the cover, so an app that kept the old picture asks for the new one.
     */
    public static function url(string $academyId, string $kind, string $id, ?string $path): ?string
    {
        $path = trim((string) $path);
        if ($path === '') {
            return null;
        }

        return str_starts_with($path, 'lms/')
            ? route('lms.share-cover', [$academyId, $kind, $id, 'v' => substr(sha1($path), 0, 10)])
            : $path;
    }

    /**
     * The JPEG for one stored cover, or null when the file is missing or cannot be drawn. A course
     * cover is wide and fills the frame; a book cover is upright and is fitted whole on white.
     */
    public static function render(string $key, string $kind): ?string
    {
        $disk = Storage::disk(LmsMedia::disk());
        $bytes = $disk->exists($key) ? (string) $disk->get($key) : '';
        $size = $bytes === '' ? false : @getimagesizefromstring($bytes);
        if ($size === false || $size[0] < 1 || $size[1] < 1 || $size[0] * $size[1] > self::MAX_PIXELS) {
            return null;
        }
        $cover = @imagecreatefromstring($bytes);
        if ($cover === false) {
            return null;
        }

        $fit = [self::WIDTH / $size[0], self::HEIGHT / $size[1]];
        $scale = $kind === 'book' ? min($fit) : max($fit);
        $w = max(1, (int) round($size[0] * $scale));
        $h = max(1, (int) round($size[1] * $scale));

        $canvas = imagecreatetruecolor(self::WIDTH, self::HEIGHT);
        imagefill($canvas, 0, 0, (int) imagecolorallocate($canvas, 255, 255, 255));
        imagecopyresampled(
            $canvas, $cover,
            intdiv(self::WIDTH - $w, 2), intdiv(self::HEIGHT - $h, 2), 0, 0,
            $w, $h, $size[0], $size[1],
        );

        ob_start();
        imagejpeg($canvas, null, 82);

        return (string) ob_get_clean();
    }
}
