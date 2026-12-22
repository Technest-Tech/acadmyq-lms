<?php

declare(strict_types=1);

namespace App\Support\Lms;

use RuntimeException;
use Symfony\Component\Process\Exception\ProcessTimedOutException;
use Symfony\Component\Process\Process;

/**
 * The real ffmpeg-backed {@see HlsTranscoder} (docs/lms/04 — VOD, phase 3b). Probes the source, then
 * shells to ffmpeg to write a small HLS ladder — 360p always, plus 720p when the source is tall
 * enough — as a VOD master playlist with MPEG-TS segments (kept plain so the delivery route can
 * rewrite segment URIs line-by-line). Reuses the same object storage as the video platform once the
 * job uploads the output. ffmpeg runs only on a host that has it; this class is never invoked in CI.
 */
final class FfmpegHlsTranscoder implements HlsTranscoder
{
    private const MASTER = 'master.m3u8';

    /** A probe reads a file's headers; it is not allowed the hours a transcode is. */
    private const PROBE_TIMEOUT_SECONDS = 120;

    public function transcode(string $sourcePath, string $outDir): TranscodeResult
    {
        $duration = $this->probeDuration($sourcePath);
        $side = $this->probeShortSide($sourcePath);
        if ($side <= 0) {
            throw new RuntimeException('This file has no video track.');
        }
        $hasAudio = $this->probeHasAudio($sourcePath);

        // The one long step. Its limit is the FIRST of the three transcode clocks (TranscodeClock):
        // ffmpeg is stopped here, with a reason, before the worker would kill the whole job.
        $this->run(
            $this->ffmpegArgs($sourcePath, $outDir, $side, $hasAudio),
            (int) config('lms.media.transcode_timeout_seconds', 7200),
        );

        if (! is_file($outDir.'/'.self::MASTER)) {
            throw new RuntimeException('ffmpeg produced no master playlist.');
        }

        return new TranscodeResult(self::MASTER, $duration);
    }

    /**
     * The HLS ladder for a source whose SHORT side is `$side`: 360p, and 720p when the source reaches
     * it. The rung is measured on the short side because a phone held upright films 1080 wide and
     * 1920 high: measured on its height, "360p" would be a strip 202 pixels wide.
     */
    private function ffmpegArgs(string $src, string $out, int $side, bool $hasAudio): array
    {
        $rungs = $side >= 720 ? [['h' => 360, 'v' => '800k', 'max' => '856k', 'buf' => '1200k'],
            ['h' => 720, 'v' => '2800k', 'max' => '2996k', 'buf' => '4200k']]
            : [['h' => 360, 'v' => '800k', 'max' => '856k', 'buf' => '1200k']];

        $args = [config('lms.media.ffmpeg_bin'), '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', $src];

        // One scaled video output per rung (H.264, fixed GOP so segments cut cleanly).
        $splits = implode('', array_map(fn (int $i): string => "[v{$i}]", array_keys($rungs)));
        $chains = [];
        foreach ($rungs as $i => $r) {
            // ffmpeg turns a phone's sideways file upright before this, so iw/ih are as it is watched.
            // yuv420p: an iPhone records HDR in 10 bits by default, which H.264 main cannot carry.
            $chains[] = "[v{$i}]scale=w='if(gt(iw,ih),-2,{$r['h']})':h='if(gt(iw,ih),{$r['h']},-2)',format=yuv420p[v{$i}out]";
        }
        $args[] = '-filter_complex';
        $args[] = '[0:v]split='.count($rungs).$splits.';'.implode(';', $chains);

        foreach ($rungs as $i => $r) {
            array_push($args,
                '-map', "[v{$i}out]",
                "-c:v:{$i}", 'libx264', "-profile:v:{$i}", 'main', '-preset', 'veryfast', '-crf', '23',
                '-g', '48', '-keyint_min', '48', '-sc_threshold', '0',
                "-b:v:{$i}", $r['v'], "-maxrate:v:{$i}", $r['max'], "-bufsize:v:{$i}", $r['buf'],
            );
        }

        // One AAC audio output per rung when the source has audio (var_stream_map pairs them 1:1).
        if ($hasAudio) {
            foreach (array_keys($rungs) as $i) {
                array_push($args, '-map', 'a:0', "-c:a:{$i}", 'aac', "-b:a:{$i}", '128k', '-ac', '2');
            }
        }

        $streamMap = implode(' ', array_map(
            fn (int $i): string => $hasAudio ? "v:{$i},a:{$i}" : "v:{$i}",
            array_keys($rungs),
        ));

        array_push($args,
            '-f', 'hls',
            '-hls_time', (string) (int) config('lms.media.hls_segment_seconds', 6),
            '-hls_playlist_type', 'vod',
            '-hls_flags', 'independent_segments',
            '-hls_segment_type', 'mpegts',
            '-hls_segment_filename', $out.'/v%v_%03d.ts',
            '-master_pl_name', self::MASTER,
            '-var_stream_map', $streamMap,
            $out.'/v%v.m3u8',
        );

        return $args;
    }

    private function probeDuration(string $src): int
    {
        $out = $this->run([
            config('lms.media.ffprobe_bin'), '-v', 'error',
            '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', $src,
        ]);

        return (int) round((float) trim($out));
    }

    /** The shorter side of the picture, the same whichever way the phone was held. 0 = no picture. */
    private function probeShortSide(string $src): int
    {
        $out = $this->run([
            config('lms.media.ffprobe_bin'), '-v', 'error', '-select_streams', 'v:0',
            '-show_entries', 'stream=width,height', '-of', 'default=nw=1:nk=1', $src,
        ]);
        $sides = array_filter(array_map('intval', preg_split('/\s+/', trim($out)) ?: []));

        return count($sides) < 2 ? 0 : min(array_slice($sides, 0, 2));
    }

    private function probeHasAudio(string $src): bool
    {
        $out = $this->run([
            config('lms.media.ffprobe_bin'), '-v', 'error', '-select_streams', 'a',
            '-show_entries', 'stream=index', '-of', 'csv=p=0', $src,
        ]);

        return trim($out) !== '';
    }

    /** Run a process, return stdout, or throw with stderr on a non-zero exit or when it runs out of time. */
    private function run(array $command, int $timeoutSeconds = self::PROBE_TIMEOUT_SECONDS): string
    {
        $process = new Process($command);
        $process->setTimeout((float) $timeoutSeconds);
        try {
            $process->run();
        } catch (ProcessTimedOutException) {
            throw new RuntimeException("ffmpeg/ffprobe did not finish within the {$timeoutSeconds} seconds allowed.");
        }

        if (! $process->isSuccessful()) {
            $err = trim($process->getErrorOutput()) ?: trim($process->getOutput());
            // The end of it: ffmpeg says what went wrong last.
            throw new RuntimeException('ffmpeg/ffprobe failed: '.mb_substr($err, -400));
        }

        return $process->getOutput();
    }
}
