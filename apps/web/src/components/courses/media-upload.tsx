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
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMediaUpload, type MediaUploadOptions } from "./use-media-upload";

/**
 * The upload control of the shared kit. What it does (reserve, send, confirm, follow the processing)
 * is `useMediaUpload`; this draws each phase.
 *
 * The idle state doubles as a drop zone: dragging a file onto it is the same path as picking one.
 *
 * An IMAGE upload (a course cover) additionally shows a thumbnail: `existingUrl` for the cover already
 * saved, swapped for a local object URL the moment a new file is picked, so the choice is visible
 * before the upload finishes rather than reading as a filename.
 */
export function MediaUpload({ accept, ...options }: MediaUploadOptions & { accept: string }) {
  const { kind, acceptProcessing = false } = options;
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
  const [dragging, setDragging] = useState(false);
  const {
    phase,
    percent,
    name,
    error,
    stall,
    canRetry,
    inServerHands,
    preview,
    busy,
    handleFile,
    checkAgain,
    retryProcessing,
    confirmAgain,
  } = useMediaUpload(options);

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
              if (!confirmAgain()) inputRef.current?.click();
            }}
          >
            <RotateCcw /> {t("retry")}
          </Button>
        </div>
      )}
    </div>
  );
}
