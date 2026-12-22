"use client";

import { CircleCheck, FileUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { BOOK_FILE_ACCEPT } from "@/components/courses/use-books";
import { useMediaUpload } from "@/components/courses/use-media-upload";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { Progress, UploadError, useFilePick, useStorageRefresh } from "../courses/uploads";

/** One file of a book, sent straight to storage: `useMediaUpload`, as for every upload in the product. */
export function FileUpload({
  onChange,
  onUploadingChange,
  onPicked,
}: {
  onChange: (assetId: string | null) => void;
  /** True while the file is still leaving this device, when closing would lose it. */
  onUploadingChange: (uploading: boolean) => void;
  /** The file just chosen, before it is sent: its name can fill an empty field. */
  onPicked: (file: File) => void;
}) {
  const t = useTranslations("courses.media");
  const tFiles = useTranslations("studio.books.files");
  const storage = useStorageRefresh(onChange);
  const media = useMediaUpload({
    kind: "DOCUMENT",
    onChange: storage.onChange,
    onBusyChange: onUploadingChange,
  });
  const pick = useFilePick((file) => {
    storage.markSent();
    onPicked(file);
    void media.handleFile(file);
  });
  const { phase } = media;

  return (
    <div className="grid grid-cols-1 gap-2" data-testid="book-file-upload" data-phase={phase}>
      {pick.field(BOOK_FILE_ACCEPT, t("chooseDoc"))}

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
          <FileUp className="text-studio-blue size-7" strokeWidth={1.6} aria-hidden />
          <span className="text-studio-ink text-sm font-bold">{tFiles("drop")}</span>
          <span className="text-studio-muted text-[13px] leading-[1.7]">{t("hintDoc")}</span>
        </button>
      )}
      {phase === "uploading" && (
        <Progress name={media.name} percent={media.percent}>
          {tFiles("keepOpen")}
        </Progress>
      )}
      {phase === "processing" && (
        <p className="text-studio-muted text-[13px]">{t("processingDoc")}</p>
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
      {(phase === "error" || phase === "failed" || phase === "stalled") && (
        <UploadError
          error={media.error ?? t("failed")}
          storageFull={media.storageFull}
          onRetry={() => {
            if (!media.confirmAgain()) pick.open();
          }}
        />
      )}
    </div>
  );
}
