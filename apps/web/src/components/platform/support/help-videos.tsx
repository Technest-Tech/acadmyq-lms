"use client";

import { Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { useHelpContent, useHelpVideos } from "@/components/help/help-data";
import { StepText } from "@/components/help/help-drawer";
import { HelpVideoCard } from "@/components/help/help-video";
import { useToast } from "@/components/ui/toast";
import { taskSlot, videoSlots } from "@/content/help/resolve";
import { HELP_TOPICS } from "@/content/help/topics";
import { removeHelpVideo, setHelpVideoLink, uploadHelpVideo } from "@/lib/help-api";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfEmpty, PfMeter, PfPanel, PfQuery, PfSelect, PfTag } from "../parts";
import { PfTable, type PfColumn } from "../table";

interface Slot {
  key: string;
  /** The page it is on, and what it explains: a tour of the page, or one task. */
  page: string;
  title: string;
  /** What the recording should walk through; none for a tour. */
  steps: readonly string[];
}

const STATES = ["missing", "ready"] as const;

/**
 * «فيديوهات المساعدة»: every place in the clients' own help where a video can play. One with none says "coming
 * soon" to them; a recording or a link plays for everyone at once.
 */
export function HelpVideos() {
  const t = useTranslations("platform.support.videos");
  const tPanel = useTranslations("platform");
  const content = useHelpContent();
  const { videos, reload } = useHelpVideos();
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const total = useMemo(() => videoSlots(HELP_TOPICS), []);
  const slots = useMemo<Slot[]>(
    () =>
      HELP_TOPICS.flatMap((topic) => {
        const text = content?.[topic.id];
        if (text === undefined) return [];
        return [
          { key: topic.id, page: text.title, title: t("tour"), steps: [] },
          ...topic.tasks.flatMap((task) => {
            const words = text.tasks[task.id];
            return words === undefined ? [] : [{ key: taskSlot(topic.id, task.id), page: text.title, title: words.title, steps: words.steps }];
          }),
        ];
      }),
    [content, t],
  );
  const pages = useMemo(() => [...new Set(slots.map((slot) => slot.page))], [slots]);
  const asked = search.trim().toLowerCase();
  const rows = slots.filter(
    (slot) =>
      (page === "" || slot.page === page) &&
      (state === "" || (state === "ready") === videos.has(slot.key)) &&
      (asked === "" || `${slot.title} ${slot.page}`.toLowerCase().includes(asked)),
  );
  const chosen = slots.find((slot) => slot.key === open);

  const columns: PfColumn<Slot>[] = [
    { key: "title", label: t("what"), cell: (slot) => slot.title },
    { key: "page", label: t("page"), cell: (slot) => slot.page },
    {
      key: "state",
      label: t("state"),
      cell: (slot) => {
        const video = videos.get(slot.key);
        return <PfTag tone={video === undefined ? "gray" : "green"}>{t(video === undefined ? "missing" : video.source === "UPLOAD" ? "uploaded" : "linked")}</PfTag>;
      },
    },
  ];

  return (
    <PfPanel title={t("title")} data-testid="help-videos">
      <div className="pf-pad">
        <PfDetail label={t("recorded")} hint={t("hint")}>
          <PfMeter used={total.filter((slot) => videos.has(slot)).length} limit={total.length} />
        </PfDetail>
      </div>
      <div className="pf-tools">
        <PfQuery value={search} onChange={setSearch} placeholder={t("search")} data-testid="videos-search" />
        <PfSelect aria-label={t("allPages")} value={page} onChange={(e) => setPage(e.target.value)} data-testid="videos-page">
          <option value="">{t("allPages")}</option>
          {pages.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("allStates")} value={state} onChange={(e) => setState(e.target.value)} data-testid="videos-state">
          <option value="">{t("allStates")}</option>
          {STATES.map((key) => (
            <option key={key} value={key}>
              {t(key)}
            </option>
          ))}
        </PfSelect>
      </div>
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(slot) => slot.key}
        onOpen={(slot) => setOpen(slot.key)}
        resetKey={`${page}|${state}|${search}`}
        empty={<PfEmpty title={content === null ? tPanel("loading") : tPanel("none")} />}
        data-testid="videos-table"
      />
      {chosen !== undefined && <SlotDrawer key={chosen.key} slot={chosen} video={videos.get(chosen.key)} onClose={() => setOpen(null)} onChanged={reload} />}
    </PfPanel>
  );
}

function SlotDrawer({ slot, video, onClose, onChanged }: { slot: Slot; video: Parameters<typeof HelpVideoCard>[0]["video"]; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("platform.support.videos");
  const tWords = useTranslations("help.admin");
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [step, setStep] = useState<"link" | "remove" | null>(null);

  const upload = async (picked: File) => {
    if (!picked.type.startsWith("video/")) return toast.error(tWords("notVideo"));
    setProgress(0);
    try {
      await uploadHelpVideo(slot.key, picked, setProgress);
      toast.success(tWords("saved"));
      onChanged();
    } catch {
      toast.error(tWords("uploadFailed"));
    } finally {
      setProgress(null);
    }
  };

  return (
    <>
      <PfDialog title={slot.title} drawer keepOpen={progress !== null} onClose={onClose} data-testid="video-drawer">
        <div className="pf-pad">
          <PfDetail label={t("page")}>{slot.page}</PfDetail>
          <PfDetail label={t("state")}>{t(video === undefined ? "missing" : video.source === "UPLOAD" ? "uploaded" : "linked")}</PfDetail>
          {video !== undefined && (
            <PfDetail label={t(video.source === "UPLOAD" ? "file" : "url")}>
              <bdi dir="ltr">{video.source === "UPLOAD" ? (video.filename ?? "—") : video.url}</bdi>
            </PfDetail>
          )}
          {video !== undefined && <HelpVideoCard video={video} label={tWords("play")} />}
          {slot.steps.length > 0 && (
            <>
              <div className="pf-group">{t("steps")}</div>
              <ol className="pf-explain pf-numbered">
                {slot.steps.map((line) => (
                  <li key={line}>
                    <StepText step={line} />
                  </li>
                ))}
              </ol>
            </>
          )}
          {progress !== null && (
            <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} style={{ marginTop: 12 }}>
              <PfMeter used={progress} limit={100} unit="%" />
            </div>
          )}
        </div>
        <div className="pf-foot">
          <input
            ref={file}
            type="file"
            accept="video/*"
            hidden
            data-testid="video-file"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (picked) void upload(picked);
            }}
          />
          {video !== undefined && (
            <button type="button" className="pf-btn pf-danger" disabled={progress !== null} onClick={() => setStep("remove")} data-testid="video-remove">
              {tWords("remove")}
            </button>
          )}
          <button type="button" className="pf-btn" disabled={progress !== null} onClick={() => setStep("link")} data-testid="video-link">
            {t("addLink")}
          </button>
          <button type="button" className="pf-btn pf-primary" disabled={progress !== null} onClick={() => file.current?.click()} data-testid="video-upload">
            <Upload size={16} aria-hidden />
            {progress !== null ? t("uploading") : tWords(video === undefined ? "upload" : "replace")}
          </button>
        </div>
      </PfDialog>
      {step === "link" && (
        <PfFormDialog
          title={t("addLink")}
          explain={slot.title}
          fields={[{ name: "url", label: tWords("linkLabel"), dir: "ltr", maxLength: 500, hint: tWords("linkHint") }]}
          submit={tWords("saveLink")}
          onClose={() => setStep(null)}
          onSubmit={async ({ url = "" }) => {
            if (!/^https?:\/\/\S+$/i.test(url)) throw new Error(tWords("badLink"));
            await setHelpVideoLink(slot.key, url);
            toast.success(tWords("saved"));
            onChanged();
          }}
          data-testid="video-link-form"
        />
      )}
      {step === "remove" && (
        <PfFormDialog
          title={tWords("remove")}
          explain={t("removeExplain", { title: slot.title })}
          submit={tWords("remove")}
          danger
          onClose={() => setStep(null)}
          onSubmit={async () => {
            await removeHelpVideo(slot.key);
            toast.success(tWords("removed"));
            onChanged();
          }}
          data-testid="video-remove-confirm"
        />
      )}
    </>
  );
}
