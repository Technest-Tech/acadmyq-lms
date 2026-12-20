<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\Storage;

/**
 * The picture a chat app shows beside a link an academy sends (WhatsApp, Messenger…): the academy's
 * logo centred on white, in the wide shape those previews are cut to.
 *
 * Not the logo file itself: a tall or tiny logo is cropped or dropped by the preview, a transparent
 * one turns black in dark mode, and WhatsApp skips large files. Drawn from the uploaded file on the
 * private disk and served beside it (Public\BrandAssetController).
 */
final class BrandShareImage
{
    private const WIDTH = 1200;

    private const HEIGHT = 630;

    /** The logo keeps inside this square, so a preview cropped to a small square still shows all of it. */
    private const LOGO_BOX = 440;

    /** Above this a photo-sized upload costs too much memory to open; the plain logo is served instead. */
    private const MAX_PIXELS = 24_000_000;

    /**
     * The preview picture for a logo URL: ours when we host the logo, the logo itself when the client
     * gave an outside address, null with no logo at all (the preview is then text only).
     */
    public static function urlFor(?string $logoUrl): ?string
    {
        $logo = trim((string) $logoUrl);
        if ($logo === '') {
            return null;
        }

        return preg_replace('~(/api/brand/[^/]+)/logo/([A-Za-z0-9_-]+)\.(?:png|jpe?g|webp)$~i', '$1/share/$2.jpg', $logo);
    }

    /** The JPEG for one stored logo, or null when the file cannot be drawn. */
    public static function render(string $path): ?string
    {
        $bytes = (string) Storage::disk('local')->get($path);
        $size = $bytes === '' ? false : @getimagesizefromstring($bytes);
        if ($size === false || $size[0] < 1 || $size[1] < 1 || $size[0] * $size[1] > self::MAX_PIXELS) {
            return null;
        }
        $logo = @imagecreatefromstring($bytes);
        if ($logo === false) {
            return null;
        }

        $scale = min(self::LOGO_BOX / $size[0], self::LOGO_BOX / $size[1]);
        $w = max(1, (int) round($size[0] * $scale));
        $h = max(1, (int) round($size[1] * $scale));

        $canvas = imagecreatetruecolor(self::WIDTH, self::HEIGHT);
        imagefill($canvas, 0, 0, (int) imagecolorallocate($canvas, 255, 255, 255));
        imagecopyresampled($canvas, $logo, intdiv(self::WIDTH - $w, 2), intdiv(self::HEIGHT - $h, 2), 0, 0, $w, $h, $size[0], $size[1]);

        ob_start();
        imagejpeg($canvas, null, 88);

        return (string) ob_get_clean();
    }
}
