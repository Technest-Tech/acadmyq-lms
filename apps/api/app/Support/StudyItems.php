<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Homework and study material a teacher hands a student or a group (`study_items`), shared by the
 * staff screens (StudyItemController) and the parent's page (GuardianPortal).
 *
 * A HOMEWORK is something to do: a title, what exactly, a day it is due, and — once the teacher
 * checks it — how it went. A MATERIAL is something to study from: a file or a link. Either may carry
 * a file and a link. The file sits on the media disk under `lms/<academy>/study/…`, the tree the
 * signed delivery routes already serve and a client's purge already removes.
 */
final class StudyItems
{
    public const KINDS = ['HOMEWORK', 'MATERIAL'];

    public const STATUSES = ['ASSIGNED', 'DONE', 'PARTIAL', 'NOT_DONE'];

    /** 20 MB — the same ceiling the receipt proofs use, inside PHP's upload limit on production. */
    public const MAX_FILE_KB = 20480;

    public const FILE_MIMES = 'pdf,jpg,jpeg,png,webp,gif,doc,docx,ppt,pptx,xls,xlsx,txt,mp3,m4a,ogg,wav,mp4';

    public const MAX_TITLE = 200;

    public const MAX_BODY = 5000;

    /**
     * Put an uploaded file on the media disk.
     *
     * @return array{file_key: string, file_name: string, file_mime: string, file_size: int}
     */
    public static function storeFile(UploadedFile $file, string $academyId, string $itemId): array
    {
        $ext = strtolower((string) ($file->getClientOriginalExtension() ?: $file->extension()));
        $ext = preg_match('/^[a-z0-9]{1,5}$/', $ext) === 1 ? $ext : 'bin';
        $dir = "lms/{$academyId}/study/{$itemId}";
        $name = ((string) Str::uuid()).'.'.$ext;
        Storage::disk(LmsMedia::disk())->putFileAs($dir, $file, $name);

        return [
            'file_key' => $dir.'/'.$name,
            'file_name' => Str::limit((string) $file->getClientOriginalName(), 180, ''),
            'file_mime' => (string) ($file->getMimeType() ?? 'application/octet-stream'),
            'file_size' => (int) $file->getSize(),
        ];
    }

    public static function deleteFile(?string $key): void
    {
        if (is_string($key) && str_starts_with($key, 'lms/') && str_contains($key, '/study/')) {
            Storage::disk(LmsMedia::disk())->delete($key);
        }
    }

    /**
     * A short-lived address that serves the file under its own name. S3 is told the name to save
     * it as; the local proxy serves the stored object as it is.
     */
    public static function fileUrl(string $key, ?string $name = null): string
    {
        if (LmsMedia::presignEnabled() && $name !== null && $name !== '') {
            $safe = str_replace(['"', '\\', "\r", "\n"], '', $name);

            return Storage::disk(LmsMedia::disk())->temporaryUrl($key, Carbon::now()->addMinutes(60), [
                'ResponseContentDisposition' => 'inline; filename="'.rawurlencode($safe).'"; filename*=UTF-8\'\''.rawurlencode($safe),
            ]);
        }

        return LmsMedia::objectUrl($key);
    }

    /**
     * The file as a screen shows it: name, size and type. The address is the caller's to add — the
     * staff screens get a signed one, the parent's page a stable one that mints it on the click.
     *
     * @return array{name: string, size: int, mime: string}|null
     */
    public static function fileOf(object $row): ?array
    {
        if (! is_string($row->file_key ?? null) || $row->file_key === '') {
            return null;
        }

        return [
            'name' => (string) ($row->file_name ?? 'file'),
            'size' => (int) ($row->file_size ?? 0),
            'mime' => (string) ($row->file_mime ?? ''),
        ];
    }

    /**
     * Every live item a set of students should see: the ones addressed to them, and the ones
     * addressed to a group they sit in now. A group's homework reaches a child only from the day
     * they joined; its material reaches every current member. One row per (item, student).
     *
     * @param  list<string>  $studentIds
     * @return Collection<int, object>
     */
    public static function forStudents(array $studentIds)
    {
        if ($studentIds === []) {
            return collect();
        }

        $columns = ['i.id', 'i.kind', 'i.title', 'i.body', 'i.due_on', 'i.link_url', 'i.file_key', 'i.file_name',
            'i.file_mime', 'i.file_size', 'i.status', 'i.status_at', 'i.created_at', 'i.group_id', 't.full_name as teacher_name'];

        $own = DB::table('study_items as i')
            ->leftJoin('teachers as t', 't.id', '=', 'i.teacher_id')
            ->whereNull('i.deleted_at')
            ->whereIn('i.student_id', $studentIds)
            ->get([...$columns, 'i.student_id', DB::raw('null as group_name')]);

        $group = DB::table('study_items as i')
            ->join('class_group_members as m', 'm.group_id', '=', 'i.group_id')
            ->join('class_groups as g', 'g.id', '=', 'i.group_id')
            ->leftJoin('teachers as t', 't.id', '=', 'i.teacher_id')
            ->whereNull('i.deleted_at')
            ->whereIn('m.student_id', $studentIds)
            ->where('m.status', 'ACTIVE')
            ->where(function ($q): void {
                $q->where('i.kind', 'MATERIAL')->orWhereRaw('i.created_at::date >= m.joined_on');
            })
            ->get([...$columns, 'm.student_id', 'g.name as group_name']);

        return $own->concat($group)->sortByDesc('created_at')->values();
    }
}
