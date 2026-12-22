"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  PanelsTopLeft,
  RotateCcw,
  Save,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import {
  Field,
  inputClass,
  selectClass,
  textareaClass,
} from "@/components/courses/form-bits";
import { EmptyState, lmsColor } from "@/components/courses/lms-ui";
import {
  ColorField,
  ImageField,
  RepeatableList,
  StringList,
} from "@/components/courses/site-editor-bits";
import {
  CompletionBar,
  PreviewPane,
  PreviewToolbar,
  SectionRow,
  Segmented,
  Switch,
  VisibilityBanner,
  type PreviewDevice,
  type PreviewFocus,
} from "@/components/courses/site-builder";
import { SiteBlockFields, type SiteFieldKit, type SiteImageFieldProps } from "@/components/courses/site-block-fields";
import {
  GROUPS,
  SECTIONS,
  visibility,
  type BlockKey,
  type SectionDef,
  type SiteSetter,
} from "@/components/courses/site-sections";
import { previewPages, useSiteEditor } from "@/components/courses/use-site-editor";
import { isStudioAccount } from "@/components/studio/account";
import { StudioSiteScreen } from "@/components/studio/site/site-screen";
import { AlertBanner } from "@/components/ui/alert";
import { useToast } from "@/components/ui/toast";
import type { LmsSiteProfile } from "@/lib/api";
import type { LearnSiteContent } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * The client's builder for their public course site (docs/lms/09).
 *
 * Two panes, the way every site builder worth using is laid out: what you are editing on the left,
 * the actual site on the right. The preview is not a mock — it is the client's own site in an
 * iframe, fed the unsaved draft over postMessage (components/learn/preview-bridge.tsx), so "what
 * this looks like" is never a question they have to publish to answer.
 *
 * The left pane is a RAIL, not one long form. A dozen content blocks stacked as accordions meant
 * that finding "the reviews strip" was a scroll and a guess; here the sections are listed in the
 * order they appear on the page, each one switchable from the list itself, and opening one shows
 * only its fields — and scrolls the preview to the strip it controls.
 *
 * Empty is still a valid answer everywhere: the site falls back to its own translated copy, so a
 * client can publish a complete site without filling in a single field.
 */

// ── screen ────────────────────────────────────────────────────────────────────

/**
 * `/lms/site` has two drawings of one document: the studio's page for a course platform, and the
 * builder a school that also sells courses always had. Same question and answer as `/lms` itself.
 */
export function LmsSiteScreen() {
  const { session } = useAuth();

  return isStudioAccount(session) ? <StudioSiteScreen /> : <SchoolSiteScreen />;
}

function SchoolSiteScreen() {
  const t = useTranslations("lms.site");
  const toast = useToast();
  const say = useCallback(
    (variant: "success" | "error", message: string) => toast[variant](message),
    [toast],
  );
  const editor = useSiteEditor(say);
  const { data, draft, error, editable, dirty, saving, set, save, discard } = editor;

  const [open, setOpen] = useState<BlockKey | null>(null);
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const [page, setPage] = useState("");
  const [focus, setFocus] = useState<PreviewFocus | null>(null);
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [copied, setCopied] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  /** Open a section: show its fields, put the preview on its page and flash the strip it owns. */
  const openSection = useCallback((section: SectionDef) => {
    setOpen(section.key);
    setView("edit");
    if (section.page !== undefined) setPage(section.page);
    if (section.anchor !== null) {
      setFocus({ anchor: section.anchor, token: Date.now() });
    }
    // Jumping between sections from the "next section" link at the bottom of a long form would
    // otherwise leave the client looking at the middle of the one they just opened.
    panelRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);

  if (!editor.canRead) {
    return <EmptyState Icon={Globe} color="slate" title={t("noAccess")} />;
  }
  if (error !== null) {
    return <AlertBanner variant="error" message={error} />;
  }
  if (draft === null || data === null) {
    return (
      <div className="space-y-4">
        <div className="bg-muted h-16 animate-pulse rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(360px,26rem)_1fr]">
          <div className="bg-muted h-[32rem] animate-pulse rounded-2xl" />
          <div className="bg-muted hidden h-[32rem] animate-pulse rounded-2xl lg:block" />
        </div>
      </div>
    );
  }

  const { liveUrl, previewPath } = editor;
  const previewSrc = previewPath === null ? null : `${previewPath}${page}?preview=1`;
  const section = SECTIONS.find((s) => s.key === open) ?? null;
  const doneCount = SECTIONS.filter((s) => s.done(draft)).length;

  return (
    <div className="flex flex-col gap-4">
      {/* ── the bar that never scrolls away: where the site is, and the one button that matters ── */}
      <header className="bg-card sticky top-0 z-30 flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 shadow-sm ring-1 ring-foreground/[0.06]">
        <span className="from-primary flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br to-emerald-400 text-white shadow-sm">
          <PanelsTopLeft className="size-5" aria-hidden />
        </span>

        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-base font-bold tracking-tight">
            {t("title")}
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-bold",
                data.site.configured
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {data.site.configured ? t("builder.published") : t("builder.notPublished")}
            </span>
          </h1>
          {data.site.url !== null ? (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(data.site.url ?? "");
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1600);
              }}
              className="text-muted-foreground hover:text-foreground group mt-0.5 flex max-w-full items-center gap-1.5 text-xs transition-colors"
            >
              <span className="truncate font-mono">
                {data.site.url.replace(/^https?:\/\//, "")}
              </span>
              {copied ? (
                <Check className="size-3.5 shrink-0 text-emerald-500" aria-hidden />
              ) : (
                <Copy className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              )}
              <span className="sr-only">{t("builder.copy")}</span>
            </button>
          ) : (
            <p className="text-muted-foreground mt-0.5 text-xs">{t("notPublished")}</p>
          )}
        </div>

        {/* On a narrow screen the two panes are tabs; from lg up they sit side by side. */}
        <Segmented
          className="lg:hidden"
          items={[
            { value: "edit", label: t("builder.edit") },
            { value: "preview", label: t("builder.preview") },
          ]}
          value={view}
          onChange={(v) => setView(v as "edit" | "preview")}
        />

        {liveUrl !== null && (
          <a
            href={liveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="border-input hover:bg-muted hidden h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors sm:inline-flex"
          >
            <ExternalLink className="size-4" aria-hidden />
            {t("openSite")}
          </a>
        )}

        {editable && (
          <div className="flex items-center gap-2">
            {dirty && (
              <button
                type="button"
                onClick={discard}
                className="border-input hover:bg-muted inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors"
              >
                <RotateCcw className="size-4" aria-hidden />
                <span className="hidden sm:inline">{t("discard")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !dirty}
              className="bg-primary text-primary-foreground inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {saving ? t("saving") : dirty ? t("save") : t("builder.saved")}
            </button>
          </div>
        )}
      </header>

      {!editable && <AlertBanner variant="info" message={t("readOnly")} />}

      {/* `grid-cols-1` below lg is load-bearing: an implicit track grows to its widest nowrap line
          (a section's truncated description), which pushed the rail off a phone's screen. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(360px,26rem)_1fr]">
        {/* ── left: the rail, or the open section's fields ── */}
        <div
          ref={panelRef}
          className={cn(
            "bg-card min-w-0 scroll-mt-24 overflow-clip rounded-2xl shadow-sm ring-1 ring-foreground/[0.06]",
            view === "preview" && "hidden lg:block",
          )}
        >
          {section === null ? (
            <>
              <CompletionBar
                done={doneCount}
                total={SECTIONS.length}
                label={t("builder.progress", { done: doneCount, total: SECTIONS.length })}
                hint={t("builder.progressHint")}
              />
              <div className="space-y-4 p-3">
                {GROUPS.map((group) => (
                  <div key={group}>
                    <p className="text-muted-foreground/70 px-2.5 pb-1 text-[10px] font-bold tracking-[0.1em] uppercase">
                      {t(`builder.group.${group}`)}
                    </p>
                    <div className="space-y-0.5">
                      {SECTIONS.filter((s) => s.group === group).map((s) => (
                        <SectionRow
                          key={s.key}
                          Icon={s.Icon}
                          color={s.color}
                          title={t(`blocks.${s.key}.title`)}
                          description={t(`blocks.${s.key}.desc`)}
                          count={s.count?.(draft)}
                          done={s.done(draft)}
                          show={s.toggle === true ? visibility(draft, s.key) : undefined}
                          onShowChange={
                            s.toggle === true
                              ? (show) =>
                                  set(s.key, { show } as Partial<LearnSiteContent[BlockKey]>)
                              : undefined
                          }
                          showLabel={t("showOnSite")}
                          onOpen={() => openSection(s)}
                          disabled={!editable}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <SectionEditor
              section={section}
              draft={draft}
              data={data}
              set={set}
              editable={editable}
              onBack={() => setOpen(null)}
              onOpen={openSection}
            />
          )}
        </div>

        {/* ── right: the site itself ── */}
        <div
          className={cn(
            // Sticky only beside the editor: on a phone the header above wraps to two rows, so a
            // fixed 5.5rem offset would slide the pane under it.
            "bg-card flex h-[calc(100dvh-12rem)] min-h-[30rem] min-w-0 flex-col overflow-hidden rounded-2xl shadow-sm ring-1 ring-foreground/[0.06] lg:sticky lg:top-[5.5rem] lg:h-[calc(100vh-9rem)]",
            view === "edit" && "hidden lg:flex",
          )}
        >
          <PreviewToolbar
            pages={previewPages(draft, (page) => t(`builder.page.${page}`))}
            page={page}
            onPageChange={setPage}
            device={device}
            onDeviceChange={setDevice}
            deviceLabels={{
              desktop: t("builder.device.desktop"),
              tablet: t("builder.device.tablet"),
              mobile: t("builder.device.mobile"),
            }}
            url={liveUrl === null ? null : `${liveUrl}${page}`}
            openLabel={t("builder.openPage")}
            liveLabel={t("builder.live")}
          />
          {previewSrc === null ? (
            <EmptyState
              Icon={Globe}
              color="slate"
              title={t("notPublished")}
              description={t("builder.noPreview")}
              className="flex-1"
            />
          ) : (
            <PreviewPane
              src={previewSrc}
              content={draft}
              device={device}
              focus={focus}
              label={t("builder.preview")}
              loadingLabel={t("builder.loadingPreview")}
              reloadLabel={t("builder.reload")}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ── the open section ──────────────────────────────────────────────────────────

function SectionEditor({
  section,
  draft,
  data,
  set,
  editable,
  onBack,
  onOpen,
}: {
  section: SectionDef;
  draft: LearnSiteContent;
  data: LmsSiteProfile;
  set: SiteSetter;
  editable: boolean;
  onBack: () => void;
  onOpen: (section: SectionDef) => void;
}) {
  const t = useTranslations("lms.site");
  const c = lmsColor(section.color);
  const index = SECTIONS.findIndex((s) => s.key === section.key);
  const next = SECTIONS[index + 1] ?? null;
  const previous = SECTIONS[index - 1] ?? null;
  const fields = { draft, defaults: data.defaults, set, kit: SCHOOL_KIT };

  return (
    <div>
      <div className="bg-card z-10 flex items-center gap-3 border-b px-3 py-3 lg:sticky lg:top-[5.5rem]">
        <button
          type="button"
          onClick={onBack}
          aria-label={t("builder.back")}
          title={t("builder.back")}
          className="hover:bg-muted text-muted-foreground hover:text-foreground rounded-lg p-1.5 transition-colors"
        >
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
        </button>
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-sm",
            c.chip,
          )}
        >
          <section.Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold tracking-tight">
            {t(`blocks.${section.key}.title`)}
          </p>
          <p className="text-muted-foreground truncate text-xs">
            {t(`blocks.${section.key}.desc`)}
          </p>
        </div>
      </div>

      <fieldset disabled={!editable} className="space-y-4 p-4">
        {section.toggle === true && (
          <VisibilityBanner
            show={visibility(draft, section.key)}
            onChange={(show) => set(section.key, { show } as Partial<LearnSiteContent[BlockKey]>)}
            shownLabel={t("builder.sectionShown")}
            hiddenLabel={t("builder.sectionHidden")}
            switchLabel={t("showOnSite")}
          />
        )}

        {section.key === "seo" ? (
          <>
            <div className="space-y-2">
              <span className="text-sm font-medium">{t("blocks.pages.title")}</span>
              <p className="text-muted-foreground text-xs">{t("blocks.pages.desc")}</p>
              <SiteBlockFields block="pages" {...fields} />
            </div>
            <div className="space-y-4 border-t pt-4">
              <SiteBlockFields block="seo" {...fields} />
            </div>
          </>
        ) : (
          <SiteBlockFields block={section.key} {...fields} />
        )}
      </fieldset>

      {/* Straight-through setup: a client who wants to fill the whole site never returns to the
          index between two sections. */}
      <div className="flex items-center gap-2 border-t px-4 py-3">
        {previous !== null && (
          <button
            type="button"
            onClick={() => onOpen(previous)}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium transition-colors"
          >
            <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden />
            {t(`blocks.${previous.key}.title`)}
          </button>
        )}
        {next !== null && (
          <button
            type="button"
            onClick={() => onOpen(next)}
            className="text-primary ms-auto inline-flex items-center gap-1.5 text-xs font-semibold transition-opacity hover:opacity-80"
          >
            {t(`blocks.${next.key}.title`)}
            <ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** The school's controls for the shared fields (components/courses/site-block-fields.tsx). */
const SCHOOL_KIT: SiteFieldKit = {
  input: inputClass,
  ltrInput: inputClass,
  select: selectClass,
  textarea: textareaClass,
  Field: ({ minor, children, ...field }) =>
    minor ? (
      <label className="block space-y-1">
        <span className="text-muted-foreground text-xs capitalize">{field.label}</span>
        {children({})}
      </label>
    ) : (
      <Field {...field}>{children({})}</Field>
    ),
  Group: ({ label, children }) => (
    <div className="space-y-2">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </div>
  ),
  Toggle: ({ label, checked, onChange }) => (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition-colors",
        checked ? "border-primary/40 bg-primary/5" : "border-input",
      )}
    >
      <span className="flex-1 font-medium">{label}</span>
      <Switch size="sm" checked={checked} onChange={onChange} label={label} />
    </div>
  ),
  ImageField: SchoolImageField,
  ColorField: ({ label, hint, optional, ...color }) => (
    <Field label={label} hint={hint} optional={optional}>
      <ColorField {...color} />
    </Field>
  ),
  StringList: ({ label, hint, optional, ...list }) => (
    <Field label={label} hint={hint} optional={optional}>
      <StringList {...list} />
    </Field>
  ),
  RepeatableList: ({ label, hint, optional, ...list }) =>
    label === undefined ? (
      <RepeatableList {...list} />
    ) : (
      <Field label={label} hint={hint} optional={optional}>
        <RepeatableList {...list} />
      </Field>
    ),
  Note: ({ children }) => (
    <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs leading-relaxed">
      {children}
    </p>
  ),
  iconLabel: (icon) => icon,
  socialLabel: (network) => network,
};

function SchoolImageField({ label, hint, optional, ...image }: SiteImageFieldProps) {
  const t = useTranslations("lms.site.builder");
  return (
    <Field label={label} hint={hint} optional={optional}>
      <ImageField {...image} emptyLabel={t("noImage")} clearLabel={t("clearImage")} />
    </Field>
  );
}
