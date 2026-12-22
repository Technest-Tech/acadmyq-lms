"use client";

import { CircleCheck, Clock, CloudUpload, FileVideo, ImagePlus, LoaderCircle, RefreshCw, RotateCcw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { useMediaUpload, type MediaUploadOptions } from "@/components/courses/use-media-upload";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioNote } from "../feedback";
import { useStudioData } from "../studio-data";
import { CoverArt } from "./cover-art";

/**
 * The studio's two upload controls: a cover (a course's, a book's, a post's) and a lesson's video. Sending the file,
 * confirming it and following its processing is `useMediaUpload`, the same as everywhere else in
 * the product; these only draw where the file stands and what can be done about it.
 */

/** Pressing it, or dropping a file on it, both hand the file over. */
export function useFilePick(onFile: (file: File) => void) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return {
    over,
    open: () => input.current?.click(),
    field: (accept: string, label: string) => (
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={label}
        tabIndex={-1}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          // The same file can be picked again after a failure.
          e.target.value = "";
        }}
      />
    ),
    drop: {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) onFile(file);
      },
    },
  };
}

/** A file on its way: its name, how far it is, and a bar. */
export function Progress({ name, percent, children }: { name: string | null; percent: number; children?: ReactNode }) {
  const t = useTranslations("courses.media");
  return (
    <div className="border-studio-rule rounded-studio-control grid grid-cols-1 gap-2.5 border p-4" data-testid="upload-progress">
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span className="text-studio-ink min-w-0 truncate font-bold" dir="auto">
          {name}
        </span>
        <span className="text-studio-muted shrink-0">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={t("uploading")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="bg-studio-sunken h-1.5 w-full overflow-hidden rounded-full"
      >
        <div className="bg-studio-blue h-full rounded-full transition-[width]" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-studio-muted text-[13px]">{children ?? t("uploading")}</p>
    </div>
  );
}

/** The upload did not go through: why, and the one thing that helps. */
export function UploadError({ error, storageFull, onRetry }: { error: string | null; storageFull: boolean; onRetry: () => void }) {
  const t = useTranslations("courses.media");
  const tPlan = useTranslations("studio.plan");
  return (
    <StudioNote
      tone="bad"
      icon={TriangleAlert}
      data-testid="upload-error"
      action={
        <span className="flex flex-wrap gap-2">
          {storageFull && (
            <StudioButton kind="outline" size="sm" href="/lms/plan">
              {tPlan("open")}
            </StudioButton>
          )}
          <StudioButton kind="outline" size="sm" icon={RotateCcw} onClick={onRetry}>
            {t("retry")}
          </StudioButton>
        </span>
      }
    >
      {error}
    </StudioNote>
  );
}

/** Storage moved: the sidebar's meter reads it again, but only for a file sent from here. */
export function useStorageRefresh(onChange: (assetId: string | null) => void) {
  const { refresh } = useStudioData();
  const sent = useRef(false);
  return {
    markSent: () => {
      sent.current = true;
    },
    onChange: (assetId: string | null) => {
      onChange(assetId);
      if (assetId !== null && sent.current) {
        sent.current = false;
        refresh();
      }
    },
  };
}

/**
 * The cover as it will look on the course's card, with the button that replaces it. `children` sits
 * between the two (the course's name and price, as in the design).
 */
export function CoverUpload({
  url,
  onChange,
  onBusyChange,
  alt,
  children,
}: {
  /** The saved cover, if any. */
  url: string | null;
  /** What the picture is, for a screen reader; "course cover" when left out. */
  alt?: string;
  onChange: MediaUploadOptions["onChange"];
  onBusyChange: (busy: boolean) => void;
  children?: ReactNode;
}) {
  const t = useTranslations("studio.courses.cover");
  const tMedia = useTranslations("courses.media");
  const storage = useStorageRefresh(onChange);
  const media = useMediaUpload({
    kind: "IMAGE",
    hasExisting: url !== null,
    existingUrl: url,
    onChange: storage.onChange,
    onBusyChange,
  });
  const pick = useFilePick((file) => {
    storage.markSent();
    void media.handleFile(file);
  });
  // A picture that did not go through is not the course's cover: show the one that is.
  const shown = media.phase === "error" ? url : media.preview;

  return (
    <div className="grid grid-cols-1 gap-4">
      {pick.field("image/*", t("choose"))}
      <div
        {...pick.drop}
        className={cn(
          "rounded-studio-control bg-studio-sunken relative aspect-[2.1] w-full overflow-hidden",
          pick.over && "outline-studio-blue outline-2 -outline-offset-2 outline-dashed",
        )}
      >
        <CoverArt url={shown} alt={shown === null ? "" : (alt ?? t("alt"))} />
      </div>
      {children}
      {media.phase === "uploading" && <Progress name={media.name} percent={media.percent} />}
      {media.phase === "processing" && <p className="text-studio-muted text-[13px]">{tMedia("processingImage")}</p>}
      {media.phase === "error" && (
        <UploadError
          error={media.error}
          storageFull={media.storageFull}
          onRetry={() => {
            if (!media.confirmAgain()) pick.open();
          }}
        />
      )}
      {media.phase !== "error" && (
        <StudioButton icon={ImagePlus} block disabled={media.busy} onClick={pick.open} data-testid="pick-cover">
          {shown === null ? t("choose") : t("replace")}
        </StudioButton>
      )}
      <p className="text-studio-muted text-[13px] leading-[1.7]">{tMedia("hintImage")}</p>
    </div>
  );
}

/**
 * A lesson's video. The file is sent once and then processed on the server, which may take longer
 * than anyone should sit here for: from that point the lesson can be saved and the page left.
 */
export function VideoUpload({
  assetId,
  onChange,
  onUploadingChange,
}: {
  /** The video a saved lesson already has: where it stands is read from the server. */
  assetId: string | null;
  onChange: MediaUploadOptions["onChange"];
  /** True while the file is still leaving this device, when closing would lose it. */
  onUploadingChange: (uploading: boolean) => void;
}) {
  const t = useTranslations("courses.media");
  const tVideo = useTranslations("studio.courses.lesson");
  const storage = useStorageRefresh(onChange);
  const media = useMediaUpload({
    kind: "VIDEO",
    assetId,
    acceptProcessing: true,
    onChange: storage.onChange,
    onBusyChange: onUploadingChange,
  });
  const pick = useFilePick((file) => {
    storage.markSent();
    void media.handleFile(file);
  });
  const { phase } = media;

  return (
    <div className="grid grid-cols-1 gap-2" data-testid="video-upload" data-phase={phase}>
      {pick.field("video/*", t("choose"))}

      {phase === "idle" && (
        <button
          type="button"
          onClick={pick.open}
          {...pick.drop}
          className={cn(
            "studio-focus studio-press border-studio-rule-strong rounded-studio-control hover:border-studio-blue hover:bg-studio-tint flex w-full flex-col items-center gap-1.5 border border-dashed px-4 py-7 text-center",
            pick.over && "border-studio-blue bg-studio-tint",
          )}
        >
          <FileVideo className="text-studio-blue size-7" strokeWidth={1.6} aria-hidden />
          <span className="text-studio-ink text-sm font-bold">{tVideo("dropVideo")}</span>
          <span className="text-studio-muted text-[13px] leading-[1.7]">{t("hint")}</span>
        </button>
      )}

      {phase === "uploading" && (
        <Progress name={media.name} percent={media.percent}>
          {tVideo("keepOpen")}
        </Progress>
      )}

      {(phase === "processing" || phase === "checking") && (
        <div role="status" className="border-studio-rule rounded-studio-control flex items-start gap-3 border p-4">
          <LoaderCircle className="text-studio-blue mt-0.5 size-5 shrink-0 animate-spin" aria-hidden strokeWidth={1.85} />
          <div className="min-w-0 text-sm leading-[1.8]">
            <p className="text-studio-ink font-bold">{phase === "checking" ? t("checking") : t("processing")}</p>
            {phase === "processing" && media.inServerHands && <p className="text-studio-muted text-[13px]">{t("processingLeave")}</p>}
          </div>
        </div>
      )}

      {/* We stopped asking. The file is not known to have failed, so this is never the red note. */}
      {phase === "stalled" && (
        <StudioNote
          tone="wait"
          icon={Clock}
          action={
            media.stall === "stuck" && media.canRetry ? (
              <StudioButton size="sm" icon={RotateCcw} onClick={() => void media.retryProcessing()}>
                {t("retryProcessing")}
              </StudioButton>
            ) : (
              <StudioButton size="sm" icon={RefreshCw} onClick={media.checkAgain}>
                {t("checkStatus")}
              </StudioButton>
            )
          }
        >
          {media.stall === "stuck"
            ? t("processingStuck")
            : media.stall === "unreachable"
              ? t("statusUnreachable")
              : `${t("stillProcessing")} ${t("processingLeave")}`}
        </StudioNote>
      )}

      {phase === "ready" && (
        <div className="bg-studio-ok-tint text-studio-ok rounded-studio-control flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
          <CircleCheck className="size-5 shrink-0" aria-hidden strokeWidth={1.85} />
          <span className="min-w-0 flex-1 basis-32 font-bold [overflow-wrap:anywhere]" dir="auto">
            {media.name ?? t("ready")}
          </span>
          <StudioButton size="sm" onClick={pick.open}>
            {t("replace")}
          </StudioButton>
        </div>
      )}

      {/* The server tried and could not process the file. The source it kept can be tried again. */}
      {phase === "failed" && (
        <StudioNote
          tone="bad"
          icon={TriangleAlert}
          action={
            <span className="flex flex-wrap gap-2">
              {media.canRetry && (
                <StudioButton size="sm" icon={RotateCcw} onClick={() => void media.retryProcessing()}>
                  {t("retryProcessing")}
                </StudioButton>
              )}
              <StudioButton size="sm" icon={CloudUpload} onClick={pick.open}>
                {t("uploadAnother")}
              </StudioButton>
            </span>
          }
        >
          {media.canRetry ? t("processingFailedRetry") : t("processingFailed")}
        </StudioNote>
      )}

      {phase === "error" && (
        <UploadError
          error={media.error}
          storageFull={media.storageFull}
          onRetry={() => {
            if (!media.confirmAgain()) pick.open();
          }}
        />
      )}
    </div>
  );
}
