"use client";

import { AudioLines, ImagePlus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { useMediaUpload } from "@/components/courses/use-media-upload";
import type { QuizMedia } from "@/lib/learn-api";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { Progress, UploadError, useFilePick, useStorageRefresh } from "../courses/uploads";

/** The picture or the sound of a question, or the picture that is an answer (`small`). */
export function StudioQuizMedia({
  media,
  alt,
  small = false,
}: {
  media: QuizMedia;
  alt: string;
  small?: boolean;
}) {
  return media.kind === "AUDIO" ? (
    <audio controls preload="metadata" src={media.url} aria-label={alt} className="block w-full max-w-md" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={media.url}
      alt={alt}
      className={cn(
        "border-studio-rule bg-studio-sunken block h-auto w-auto max-w-full rounded-[7px] border object-contain",
        small ? "max-h-28" : "max-h-64",
      )}
    />
  );
}

/** What is on a question now, with the way to take it off. */
export function StudioMediaShown({
  media,
  alt,
  removeLabel,
  small,
  onRemove,
}: {
  media: QuizMedia;
  alt: string;
  removeLabel: string;
  small?: boolean;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <StudioQuizMedia media={media} alt={alt} small={small} />
      </div>
      <StudioIconButton icon={X} label={removeLabel} onClick={onRemove} />
    </div>
  );
}

/**
 * A button that sends one file, and draws where it stands under itself. The file is READY as soon as it
 * is confirmed (nothing here is a video), and it is shown from this device until the quiz is read again.
 */
export function StudioFileButton({
  kind,
  label,
  name,
  iconOnly = false,
  onFile,
  onBusy,
}: {
  kind: QuizMedia["kind"];
  label: string;
  /** Says which question or answer it is for, where the label alone does not. */
  name: string;
  iconOnly?: boolean;
  onFile: (media: QuizMedia) => void;
  /** A quiz is not saved while one of its files is on its way. */
  onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations("courses.media");
  const sent = useRef<File | null>(null);
  const storage = useStorageRefresh((id) => {
    // The link is kept for as long as the page is: what it shows outlives this button.
    if (id !== null && sent.current) onFile({ id, kind, url: URL.createObjectURL(sent.current) });
  });
  const media = useMediaUpload({ kind, onChange: storage.onChange });
  const pick = useFilePick((file) => {
    storage.markSent();
    sent.current = file;
    void media.handleFile(file);
  });
  const { busy } = media;
  useEffect(() => {
    if (!busy) return;
    onBusy(true);
    return () => onBusy(false);
  }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const Icon = kind === "AUDIO" ? AudioLines : ImagePlus;
  return (
    <>
      {pick.field(kind === "AUDIO" ? "audio/*" : "image/png,image/jpeg,image/webp,image/gif", name)}
      {iconOnly ? (
        <StudioIconButton icon={Icon} label={name} disabled={busy} onClick={pick.open} />
      ) : (
        <StudioButton kind="quiet" size="sm" icon={Icon} disabled={busy} onClick={pick.open} aria-label={name}>
          {label}
        </StudioButton>
      )}
      {(busy || media.phase === "error") && (
        <div className="order-last w-full basis-full">
          {media.phase === "error" ? (
            <UploadError
              error={media.error}
              storageFull={media.storageFull}
              onRetry={() => {
                if (!media.confirmAgain()) pick.open();
              }}
            />
          ) : (
            <Progress name={media.name} percent={media.percent}>
              {media.phase === "processing" ? t("processingImage") : undefined}
            </Progress>
          )}
        </div>
      )}
    </>
  );
}
