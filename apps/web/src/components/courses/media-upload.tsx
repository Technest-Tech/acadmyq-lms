"use client";

import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { pollMediaAsset } from "@/components/courses/media-poll";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  confirmMediaUploaded,
  getMediaAsset,
  MediaUploadError,
  requestMediaUpload,
  retryMediaProcessing,
  uploadFileToTarget,
  type MediaKind,
} from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * `checking`  an already-uploaded asset whose state is being read from the server;
 * `stalled`   not finished and we are no longer asking — NOT a failure (see media-poll.ts);
 * `failed`    the server could not process the file (the asset exists; it may be retried);
 * `error`     the upload itself did not go through (nothing usable was stored).
 */
type Phase =
  | "idle"
  | "uploading"
  | "checking"
  | "processing"
  | "stalled"
  | "ready"
  | "failed"
  | "error";

type StallReason = "waited" | "unreachable" | "stuck";

/** A confirm lost to the network is asked again this many times before the person is told. */
const CONFIRM_ATTEMPTS = 3;

/** The API refused the file because the plan's media storage is full (402, App\Support\LmsMedia). */
function isStorageFull(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    e.status === 402 &&
    (e.body as { code?: string } | undefined)?.code === "storage_limit_reached"
  );
}

/**
 * Direct-to-storage media upload with progress (docs/lms/04). Reserve → PUT the file to the returned
 * target (presigned S3, or a signed proxy on a local disk) → confirm. A file that needs no processing
 * is READY at once; a video that is transcoded goes PROCESSING and is followed until READY/FAILED.
 *
 * The asset's state lives on the server, not in this component (docs/lms/14 R5). Give it `assetId` —
 * the asset a saved lesson already points at — and it reads where that file stands and carries on
 * from there: processing, ready or failed. A long video outlasts any wait, so when the asking stops
 * the component says exactly that and offers to check again; it never reports that as a failure.
 * The upload itself is one request: if it is cut off, the file is uploaded again from the start.
 *
 * The idle state doubles as a drop zone — dragging a file onto it is the same path as picking one.
 *
 * An IMAGE upload (a course cover) additionally shows a thumbnail: `existingUrl` for the cover already
 * saved, swapped for a local object URL the moment a new file is picked, so the choice is visible
 * before the upload finishes rather than reading as a filename.
 */
export function MediaUpload({
  kind,
  accept,
  hasExisting = false,
  existingUrl = null,
  assetId = null,
  acceptProcessing = false,
  onChange,
  onBusyChange,
}: {
  kind: MediaKind;
  accept: string;
  hasExisting?: boolean;
  existingUrl?: string | null;
  /** An asset uploaded earlier (the one a saved lesson holds): its state is read from the server. */
  assetId?: string | null;
  /**
   * Hand the asset to `onChange` as soon as the upload is confirmed, while it is still processing —
   * for a form that may be saved, and left, before a long video is ready.
   */
  acceptProcessing?: boolean;
  onChange: (assetId: string | null) => void;
  /** Fires while a file is uploading/processing, so a parent form can hold its submit button. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations("courses.media");
  // The copy is per-kind: a cover picker must not tell you to choose a video in MP4 or WebM, and a
  // book upload must not either. IMAGE and DOCUMENT each carry their own three lines; every other
  // kind keeps the original video wording.
  const isImage = kind === "IMAGE";
  const copy = (base: "choose" | "hint" | "processing") =>
    kind === "IMAGE"
      ? (`${base}Image` as const)
      : kind === "DOCUMENT"
        ? (`${base}Doc` as const)
        : base;
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>(
    assetId !== null ? "checking" : hasExisting ? "ready" : "idle",
  );
  const [percent, setPercent] = useState(0);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [stall, setStall] = useState<StallReason>("waited");
  const [canRetry, setCanRetry] = useState(false);
  // The upload reached storage but its confirm did not get through: retry asks again, uploads nothing.
  const [unconfirmed, setUnconfirmed] = useState(false);
  // The server has the file and is working on it — from here the person no longer has to wait.
  const [inServerHands, setInServerHands] = useState(false);

  // The asset this component is showing: the one handed in, or the one just uploaded.
  const currentId = useRef<string | null>(assetId);
  // Each follow-up of an asset gets a number; a newer one (or unmounting) silences the older.
  const watchSeq = useRef(0);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  const [preview, setPreview] = useState<string | null>(existingUrl);

  // Object URLs are only freed by revoking them; hold the latest so replace + unmount both clean up.
  const objectUrlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (objectUrlRef.current !== null) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  // Follow the saved cover when the parent refetches it — otherwise the thumbnail is frozen at
  // whatever the first render happened to see. A locally picked file always wins: it is already
  // the image being saved, so swapping to the server copy would only flash the old one back.
  useEffect(() => {
    if (objectUrlRef.current === null) setPreview(existingUrl);
  }, [existingUrl]);

  /**
   * Ask the server where the asset stands until it settles, then show that. `fresh` is an upload made
   * in this sitting: only then does a failure take the asset back from the parent form — an asset a
   * saved lesson already holds stays attached to it whatever its state.
   */
  const follow = useCallback(async (id: string, fresh: boolean) => {
    const seq = ++watchSeq.current;
    const outcome = await pollMediaAsset(id, {
      fetchAsset: getMediaAsset,
      isAborted: () => watchSeq.current !== seq,
      onProcessing: (asset) => {
        setName((n) => n ?? asset.original_filename);
        setInServerHands(true);
        setPhase("processing");
      },
    });
    if (watchSeq.current !== seq) return;

    switch (outcome.kind) {
      case "ready":
        setName((n) => n ?? outcome.asset.original_filename);
        setPhase("ready");
        onChangeRef.current(id);
        break;
      case "failed":
        setError(null);
        setCanRetry(outcome.asset.can_retry);
        setPhase("failed");
        if (fresh) onChangeRef.current(null);
        break;
      case "stalled":
        setStall(outcome.reason);
        setCanRetry(outcome.asset?.can_retry ?? false);
        setPhase("stalled");
        break;
      case "missing":
        currentId.current = null;
        setPhase("idle");
        onChangeRef.current(null);
        break;
      case "aborted":
        break;
    }
  }, []);

  // An asset handed in is followed from the server's answer — on mount, and again if the parent
  // points at a different one. Leaving the screen stops the asking, not the processing.
  useEffect(() => {
    if (assetId !== null) {
      currentId.current = assetId;
      setPhase("checking");
      void follow(assetId, false);
    }
    return () => {
      watchSeq.current += 1;
    };
  }, [assetId, follow]);

  /** Confirm the upload; a confirm that never got an answer is asked again (it is safe to repeat). */
  async function confirm(id: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await confirmMediaUploaded(id);
      } catch (e) {
        if (e instanceof ApiError || attempt >= CONFIRM_ATTEMPTS) throw e;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }

  /** From a stored-but-unsettled upload to its final state. Shared by a new upload and its retry. */
  async function settle(id: string) {
    const seq = ++watchSeq.current;
    setError(null);
    setUnconfirmed(false);
    setPhase("processing");
    try {
      const res = await confirm(id);
      if (watchSeq.current !== seq) return;
      if (res.status === "READY") {
        setPhase("ready");
        onChange(id);
        return;
      }
      if (acceptProcessing) onChange(id);
      await follow(id, true);
    } catch (e) {
      if (watchSeq.current !== seq) return;
      // No answer at all: the file is in storage and nothing is wrong with it. Retry asks again.
      const lost = !(e instanceof ApiError);
      setUnconfirmed(lost);
      setPhase("error");
      setError(
        lost ? t("confirmFailed") : isStorageFull(e) ? t("storageFull") : e instanceof Error ? e.message : t("failed"),
      );
      onChange(null);
    }
  }

  async function handleFile(file: File) {
    const seq = ++watchSeq.current; // stop following whatever was shown before
    currentId.current = null;
    setError(null);
    setUnconfirmed(false);
    setInServerHands(false);
    setName(file.name);
    setPhase("uploading");
    setPercent(0);
    onChange(null);
    if (isImage) {
      if (objectUrlRef.current !== null) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = URL.createObjectURL(file);
      setPreview(objectUrlRef.current);
    }
    let mediaAssetId: string;
    try {
      const reserved = await requestMediaUpload({
        filename: file.name,
        content_type: file.type || "application/octet-stream",
        kind,
        size_bytes: file.size,
      });
      mediaAssetId = reserved.mediaAssetId;
      await uploadFileToTarget(reserved.upload, file, setPercent);
    } catch (e) {
      if (watchSeq.current !== seq) return;
      setPhase("error");
      setError(uploadErrorMessage(e));
      onChange(null);
      return;
    }
    // The screen went away, or another file was picked, while this one was on its way.
    if (watchSeq.current !== seq) return;
    currentId.current = mediaAssetId;
    await settle(mediaAssetId);
  }

  /** Why the file did not reach storage, in words that say what to do next. */
  function uploadErrorMessage(e: unknown): string {
    if (e instanceof MediaUploadError) {
      if (e.status === 403) return t("uploadExpired");
      if (e.status === null) return t("uploadInterrupted");
      return t("failed");
    }
    if (isStorageFull(e)) return t("storageFull");
    return e instanceof Error ? e.message : t("failed");
  }

  /** "Check status": ask the server again, for as long as before. */
  function checkAgain() {
    const id = currentId.current;
    if (id === null) return;
    setPhase("checking");
    void follow(id, false);
  }

  /** Process the stored source again — nothing is uploaded. */
  async function retryProcessing() {
    const id = currentId.current;
    if (id === null) return;
    const seq = ++watchSeq.current;
    setError(null);
    setPhase("processing");
    try {
      await retryMediaProcessing(id);
      if (watchSeq.current !== seq) return;
      if (acceptProcessing) onChange(id);
    } catch {
      // Refused (the source is gone, or it moved on by itself) or unreachable: either way the
      // server's own answer about the asset, read next, is what the person should see.
      if (watchSeq.current !== seq) return;
    }
    await follow(id, false);
  }

  // A form that accepts a processing video is not held by it: that is the point of accepting it.
  const busy = phase === "uploading" || (phase === "processing" && !acceptProcessing);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.target.value = "";
        }}
      />

      {/* A cover with a thumbnail: the picture IS the control, so it replaces the drop zone and the
          generic "uploaded" row. Progress still renders below via the shared phase blocks. */}
      {isImage && preview !== null && phase !== "error" && (
        <div className="border-input overflow-hidden rounded-xl border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="" className="aspect-video w-full bg-muted object-cover" />
          <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
            <span className="text-muted-foreground truncate text-xs">{name ?? t("ready")}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {t("replace")}
            </Button>
          </div>
        </div>
      )}

      {phase === "idle" && !(isImage && preview !== null) && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFile(file);
          }}
          className={cn(
            "flex w-full flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-sm transition-colors",
            dragging
              ? "border-primary bg-primary/5"
              : "border-input hover:border-primary/40 hover:bg-muted/50",
          )}
        >
          <span
            className={cn(
              "flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-purple-500 text-white shadow-md transition-transform",
              dragging && "scale-110",
            )}
          >
            <UploadCloud className="size-5" />
          </span>
          <span className="mt-1 font-medium">{t(copy("choose"))}</span>
          <span className="text-muted-foreground text-xs">{t(copy("hint"))}</span>
        </button>
      )}

      {phase === "uploading" && (
        <div className="border-input rounded-xl border p-4">
          <div className="mb-2 flex items-center justify-between gap-3 text-xs">
            <span className="truncate font-medium">{name}</span>
            <span className="text-muted-foreground shrink-0 tabular-nums">{percent}%</span>
          </div>
          <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-purple-500 transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-muted-foreground mt-2 text-xs">{t("uploading")}</p>
        </div>
      )}

      {(phase === "processing" || phase === "checking") && (
        <div className="border-input text-muted-foreground space-y-1.5 rounded-xl border p-4 text-sm">
          <div className="flex items-center gap-2.5">
            <Loader2 className="text-primary size-4 shrink-0 animate-spin" />
            <span className="truncate">
              {phase === "checking" ? t("checking") : t(copy("processing"))}
            </span>
          </div>
          {phase === "processing" && acceptProcessing && inServerHands && (
            <p className="text-xs">{t("processingLeave")}</p>
          )}
        </div>
      )}

      {/* We stopped asking. The file is not known to have failed, so this is never the red box. */}
      {phase === "stalled" && (
        <div className="space-y-2.5 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm dark:border-amber-800/50 dark:bg-amber-950/30">
          <span className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
            <Clock className="mt-0.5 size-4 shrink-0" />
            <span>
              {stall === "stuck"
                ? t("processingStuck")
                : stall === "unreachable"
                  ? t("statusUnreachable")
                  : t("stillProcessing")}
            </span>
          </span>
          {stall === "waited" && acceptProcessing && (
            <p className="text-muted-foreground text-xs">{t("processingLeave")}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {stall === "stuck" && canRetry ? (
              <Button type="button" variant="outline" size="sm" onClick={() => void retryProcessing()}>
                <RotateCcw /> {t("retryProcessing")}
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={checkAgain}>
                <RefreshCw /> {t("checkStatus")}
              </Button>
            )}
          </div>
        </div>
      )}

      {phase === "ready" && !(isImage && preview !== null) && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300/50 bg-emerald-50 p-4 text-sm dark:border-emerald-800/50 dark:bg-emerald-950/30">
          <span className="flex min-w-0 items-center gap-2 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="size-4 shrink-0" />
            <span className="truncate font-medium">{name ?? t("ready")}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {t("replace")}
          </Button>
        </div>
      )}

      {/* The server tried and could not process the file. The source it kept can be tried again. */}
      {phase === "failed" && (
        <div className="border-destructive/30 bg-destructive/8 dark:bg-destructive/10 space-y-2.5 rounded-xl border p-4 text-sm">
          <span className="text-destructive flex items-start gap-2">
            <XCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error ?? (canRetry ? t("processingFailedRetry") : t("processingFailed"))}</span>
          </span>
          <div className="flex flex-wrap gap-2">
            {canRetry && (
              <Button type="button" variant="outline" size="sm" onClick={() => void retryProcessing()}>
                <RotateCcw /> {t("retryProcessing")}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
              <UploadCloud /> {t("uploadAnother")}
            </Button>
          </div>
        </div>
      )}

      {phase === "error" && (
        <div className="border-destructive/30 bg-destructive/8 dark:bg-destructive/10 space-y-2.5 rounded-xl border p-4 text-sm">
          <span className="text-destructive flex items-start gap-2">
            <XCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const id = currentId.current;
              if (unconfirmed && id !== null) void settle(id);
              else inputRef.current?.click();
            }}
          >
            <RotateCcw /> {t("retry")}
          </Button>
        </div>
      )}
    </div>
  );
}
