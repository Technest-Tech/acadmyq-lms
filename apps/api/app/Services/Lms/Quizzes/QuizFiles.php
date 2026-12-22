<?php

declare(strict_types=1);

namespace App\Services\Lms\Quizzes;

use App\Support\Lms\Refusal;
use App\Support\LmsMedia;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * The files learners hand in as answers (docs/lms/v1 V1-11, step 5).
 *
 * Each is a `media_assets` row on the media disk, so it counts in the trainer's storage, and a
 * `quiz_answer_files` row that says whose answer it is. It is private: no signed link is ever made for
 * one, it is only streamed to its learner or to the academy's staff, after the caller checked which.
 *
 * What a file IS is read from its content, and only what is on {@see TYPES} is taken: these open in the
 * trainer's browser, so nothing that can carry a script may pass. HEIC is not among them because most
 * browsers cannot show it; an iPhone sends a JPEG to a page that does not ask for HEIC.
 */
final class QuizFiles
{
    public const MAX_MB = 15;

    /** The most files one question may ask for. */
    public const MAX_FILES = 5;

    /** What a trainer may ask for → the kind of asset it is stored as. */
    public const KINDS = ['IMAGE' => 'IMAGE', 'PDF' => 'DOCUMENT', 'AUDIO' => 'AUDIO'];

    /** Content type → [kind, the ending it is stored under]. */
    private const TYPES = [
        'image/jpeg' => ['IMAGE', 'jpg'],
        'image/png' => ['IMAGE', 'png'],
        'image/webp' => ['IMAGE', 'webp'],
        'image/gif' => ['IMAGE', 'gif'],
        'application/pdf' => ['PDF', 'pdf'],
        'audio/mpeg' => ['AUDIO', 'mp3'],
        'audio/mp4' => ['AUDIO', 'm4a'],
        'audio/x-m4a' => ['AUDIO', 'm4a'],
        'audio/aac' => ['AUDIO', 'aac'],
        'audio/x-hx-aac-adts' => ['AUDIO', 'aac'],
        'audio/wav' => ['AUDIO', 'wav'],
        'audio/x-wav' => ['AUDIO', 'wav'],
        'audio/ogg' => ['AUDIO', 'ogg'],
        'audio/webm' => ['AUDIO', 'webm'],
        'audio/flac' => ['AUDIO', 'flac'],
        'audio/x-flac' => ['AUDIO', 'flac'],
    ];

    /** Boxes that hold sound or video alike: a recording says which only by its name's ending. */
    private const CONTAINERS = [
        'video/mp4' => ['m4a', 'mp4a', 'm4b'],
        'video/webm' => ['webm', 'weba'],
        'application/ogg' => ['ogg', 'oga', 'opus'],
        'video/3gpp' => ['m4a', '3gp', '3gpp'],
        // Some MP3s start with a frame no reader of first bytes knows.
        'application/octet-stream' => ['mp3'],
    ];

    private const SERVED_AS = [
        'jpg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'gif' => 'image/gif',
        'pdf' => 'application/pdf', 'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'aac' => 'audio/aac',
        'wav' => 'audio/wav', 'ogg' => 'audio/ogg', 'webm' => 'audio/webm',
        'flac' => 'audio/flac',
    ];

    /**
     * Keep a file as part of the answer to one question of an open paper.
     *
     * @param  array<string,mixed>  $question  a FILE question from the paper
     * @return array{id: string, name: string, kind: string, size_bytes: int}
     */
    public static function add(string $academyId, string $attemptId, array $question, ?UploadedFile $file): array
    {
        // PHP hands over a broken upload, not a big one, when its own limit is lower than ours.
        $dropped = $file !== null && in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true);
        if ($dropped || ($file?->isValid() && $file->getSize() > self::MAX_MB * 1024 * 1024)) {
            Refusal::because('quiz_file_too_large', 'The file is larger than '.self::MAX_MB.' MB.', extra: ['max_mb' => self::MAX_MB]);
        }
        if ($file === null || ! $file->isValid() || $file->getSize() === 0) {
            Refusal::because('quiz_file_failed', 'The file did not arrive. Try again.');
        }
        [$kind, $ending] = self::typeOf($file);
        if ($kind === null || ! in_array($kind, $question['kinds'], true)) {
            Refusal::because('quiz_file_type', 'This question does not take that kind of file.', extra: ['kinds' => $question['kinds']]);
        }
        $count = DB::table('quiz_answer_files')->where('academy_id', $academyId)
            ->where('attempt_id', $attemptId)->where('question_id', $question['id'])->count();
        if ($count >= $question['max_files']) {
            Refusal::because('quiz_files_full', 'This question takes no more files.', extra: ['max_files' => $question['max_files']]);
        }
        if (! LmsMedia::hasRoom($academyId, (int) $file->getSize())) {
            Refusal::because('quiz_file_no_room', 'The site cannot take files right now.');
        }

        $assetId = (string) Str::uuid();
        $key = LmsMedia::sourceKey($academyId, $assetId, $ending);
        $name = mb_substr(trim(basename(str_replace('\\', '/', $file->getClientOriginalName()))), 0, 200) ?: "file.{$ending}";
        $size = (int) $file->getSize();
        if (Storage::disk(LmsMedia::disk())->putFileAs(dirname($key), $file, basename($key)) === false) {
            Refusal::because('quiz_file_failed', 'The file could not be kept. Try again.');
        }
        DB::table('media_assets')->insert([
            'id' => $assetId, 'academy_id' => $academyId, 'kind' => self::KINDS[$kind], 'status' => 'READY',
            'original_filename' => $name, 'storage_key' => $key, 'playback_path' => $key, 'size_bytes' => $size,
        ]);
        $id = (string) Str::uuid7();
        DB::table('quiz_answer_files')->insert([
            'id' => $id, 'academy_id' => $academyId, 'attempt_id' => $attemptId,
            'question_id' => $question['id'], 'media_asset_id' => $assetId,
        ]);

        return ['id' => $id, 'name' => $name, 'kind' => $kind, 'size_bytes' => $size];
    }

    /**
     * The files of one paper by question, in the order they were added.
     *
     * @return array<string, list<array{id: string, name: string, kind: string, size_bytes: int}>>
     */
    public static function of(string $academyId, string $attemptId): array
    {
        return self::rows($academyId)->where('f.attempt_id', $attemptId)->orderBy('f.id')
            ->get(['f.id', 'f.question_id', 'm.original_filename', 'm.kind', 'm.size_bytes'])
            ->groupBy('question_id')
            ->map(fn (Collection $files): array => $files->map(fn (object $f): array => [
                'id' => (string) $f->id,
                'name' => (string) $f->original_filename,
                'kind' => (string) array_search((string) $f->kind, self::KINDS, true),
                'size_bytes' => (int) $f->size_bytes,
            ])->values()->all())
            ->all();
    }

    /** One file with the attempt it belongs to, or null. */
    public static function find(string $academyId, string $id): ?object
    {
        return self::rows($academyId)->join('quiz_attempts as a', 'a.id', '=', 'f.attempt_id')->where('f.id', $id)
            ->first(['f.id', 'f.attempt_id', 'f.media_asset_id', 'a.learner_id', 'a.quiz_id', 'm.original_filename', 'm.storage_key']);
    }

    /** @param object $file as {@see find()} gives it, once the caller knows who may open it */
    public static function stream(object $file): StreamedResponse
    {
        $disk = Storage::disk(LmsMedia::disk());
        abort_unless($disk->exists($file->storage_key), 404, 'File not found.');

        return $disk->response($file->storage_key, (string) $file->original_filename, [
            'Content-Type' => self::SERVED_AS[pathinfo((string) $file->storage_key, PATHINFO_EXTENSION)] ?? 'application/octet-stream',
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'no-store',
            'X-Robots-Tag' => 'noindex, nofollow',
        ]);
    }

    /** Remove one file: its row, what it holds of the storage, and the file itself. */
    public static function remove(string $academyId, object $file): void
    {
        self::drop($academyId, [(string) $file->media_asset_id]);
    }

    /** Before an attempt, or a quiz with all of them, is deleted: its files go with it. */
    public static function removeAll(string $academyId, ?string $attemptId = null, ?string $quizId = null): void
    {
        self::drop($academyId, DB::table('quiz_answer_files')->where('academy_id', $academyId)
            ->when($attemptId !== null, fn ($q) => $q->where('attempt_id', $attemptId))
            ->when($quizId !== null, fn ($q) => $q->whereIn('attempt_id',
                DB::table('quiz_attempts')->where('academy_id', $academyId)->where('quiz_id', $quizId)->select('id')))
            ->pluck('media_asset_id')->all());
    }

    // ── internals ────────────────────────────────────────────────────────────

    private static function rows(string $academyId): Builder
    {
        return DB::table('quiz_answer_files as f')->join('media_assets as m', 'm.id', '=', 'f.media_asset_id')
            ->where('f.academy_id', $academyId);
    }

    /** @param list<string> $assets */
    private static function drop(string $academyId, array $assets): void
    {
        foreach (array_chunk($assets, 500) as $some) {
            // `quiz_answer_files` goes with it.
            DB::table('media_assets')->where('academy_id', $academyId)->whereIn('id', $some)->delete();
        }
        // The row first: a file left behind is found by the storage sweep, a row without its file is not.
        DB::afterCommit(function () use ($academyId, $assets): void {
            foreach ($assets as $asset) {
                rescue(fn () => Storage::disk(LmsMedia::disk())->deleteDirectory("lms/{$academyId}/{$asset}"));
            }
        });
    }

    /** @return array{0: ?string, 1: ?string} its kind and the ending it is stored under, by its content */
    private static function typeOf(UploadedFile $file): array
    {
        $type = strtolower((string) $file->getMimeType());
        $named = strtolower($file->getClientOriginalExtension());
        if (in_array($named, self::CONTAINERS[$type] ?? [], true)) {
            return ['AUDIO', ['weba' => 'webm', 'oga' => 'ogg', 'opus' => 'ogg', 'webm' => 'webm', 'ogg' => 'ogg', 'mp3' => 'mp3'][$named] ?? 'm4a'];
        }

        return self::TYPES[$type] ?? [null, null];
    }
}
