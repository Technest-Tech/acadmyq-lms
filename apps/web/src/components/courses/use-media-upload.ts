"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { pollMediaAsset } from "@/components/courses/media-poll";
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

/**
 * `checking`  an already-uploaded asset whose state is being read from the server;
 * `stalled`   not finished and we are no longer asking — NOT a failure (see media-poll.ts);
 * `failed`    the server could not process the file (the asset exists; it may be retried);
 * `error`     the upload itself did not go through (nothing usable was stored).
 */
export type MediaPhase =
  | "idle"
  | "uploading"
  | "checking"
  | "processing"
  | "stalled"
  | "ready"
  | "failed"
  | "error";

export type MediaStallReason = "waited" | "unreachable" | "stuck";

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
 * The asset's state lives on the server, not in the screen (docs/lms/14 R5). Give it `assetId` (the
 * asset a saved lesson already points at) and it reads where that file stands and carries on from
 * there: processing, ready or failed. A long video outlasts any wait, so when the asking stops the
 * phase is `stalled`, never a failure, and `checkAgain` asks once more. The upload itself is one
 * request: if it is cut off, the file is uploaded again from the start.
 *
 * This is the whole of the logic; `MediaUpload` (the school's kit) and the studio's cover and video
 * controls only draw it.
 */
export interface MediaUploadOptions {
  kind: MediaKind;
  hasExisting?: boolean;
  /** The image already saved, shown until a new file is picked. */
  existingUrl?: string | null;
  /** An asset uploaded earlier (the one a saved lesson holds): its state is read from the server. */
  assetId?: string | null;
  /**
   * Hand the asset to `onChange` as soon as the upload is confirmed, while it is still processing:
   * for a form that may be saved, and left, before a long video is ready.
   */
  acceptProcessing?: boolean;
  onChange: (assetId: string | null) => void;
  /** Fires while a file is uploading/processing, so a parent form can hold its submit button. */
  onBusyChange?: (busy: boolean) => void;
}

export function useMediaUpload({
  kind,
  hasExisting = false,
  existingUrl = null,
  assetId = null,
  acceptProcessing = false,
  onChange,
  onBusyChange,
}: MediaUploadOptions) {
  const t = useTranslations("courses.media");
  const isImage = kind === "IMAGE";
  const [phase, setPhase] = useState<MediaPhase>(
    assetId !== null ? "checking" : hasExisting ? "ready" : "idle",
  );
  const [percent, setPercent] = useState(0);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The refusal was the plan's storage: the way out is the plan, not another try.
  const [storageFull, setStorageFull] = useState(false);
  const [stall, setStall] = useState<MediaStallReason>("waited");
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
        setStorageFull(false);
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
    setStorageFull(false);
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
      setStorageFull(isStorageFull(e));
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
    setStorageFull(false);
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
      setStorageFull(isStorageFull(e));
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
    setStorageFull(false);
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

  return {
    phase,
    percent,
    name,
    error,
    storageFull,
    stall,
    canRetry,
    inServerHands,
    preview,
    busy,
    handleFile,
    checkAgain,
    retryProcessing,
    /**
     * After `error`: asks again to confirm a file that did arrive, and says true. False means there
     * is nothing stored to confirm, so a file has to be picked again.
     */
    confirmAgain(): boolean {
      const id = currentId.current;
      if (!unconfirmed || id === null) return false;
      void settle(id);
      return true;
    },
  };
}

export type MediaUploadState = ReturnType<typeof useMediaUpload>;
