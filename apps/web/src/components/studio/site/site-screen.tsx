"use client";

import { Eye, Lock, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { SiteBlockFields, type SiteLeadField } from "@/components/courses/site-block-fields";
import {
  BRAND_PRESETS,
  SECTIONS,
  visibility,
  type BlockKey,
  type SiteBlock,
} from "@/components/courses/site-sections";
import { useFlash } from "@/components/courses/use-flash";
import { useSiteEditor } from "@/components/courses/use-site-editor";
import type { LearnSiteContent } from "@/lib/learn-api";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioDisclosure, StudioField, StudioSwitch, textareaFieldClass } from "../courses/fields";
import { StudioChip, StudioCount, StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioHeading, StudioPageHeader, StudioPanel } from "../panel";
import { StudioSaveBar, type SaveBarLine } from "../save-bar";
import { useUnsavedPage } from "../unsaved";
import { SiteColorField, SiteImageField, useSiteKit } from "./site-fields";
import { SitePreviewDialog, SitePreviewPanel } from "./site-preview";

/** What the two first cards ask for, and so the panels below leave out. */
const LEAD: readonly SiteLeadField[] = [
  "brand.name",
  "brand.color",
  "brand.logo_url",
  "hero.title",
  "hero.subtitle",
  "hero.image_url",
  "about.body",
];

/** Everything else the site is made of, in quiet panels, in the order a visitor meets it. */
const PANELS: { group: "home" | "site" | "settings"; blocks: SiteBlock[] }[] = [
  { group: "home", blocks: ["hero", "stats", "features", "steps", "about", "instructors", "testimonials", "faq", "cta"] },
  { group: "site", blocks: ["brand", "pages", "contact", "footer"] },
  { group: "settings", blocks: ["seo", "legal"] },
];

/**
 * `/lms/site` in the studio: the approved "customise my site" on the trainer's real site.
 *
 *   identity: name, logo, colour              |  the site in small, as it is typed,
 *   the first words: headline, picture, about |  and its address (stays in view)
 *   every other section, closed               |
 *   the bar that stays: what happened, undo, preview, save
 *
 * The document, its saving and its rules are `useSiteEditor`, and every field of the closed panels is
 * `SiteBlockFields`: both shared with the school's builder. There is one draft for the whole page, so
 * opening or closing a panel never touches what was typed.
 */
export function StudioSiteScreen() {
  const t = useTranslations("lms.site");
  const tStudio = useTranslations("studio.site");
  const tNav = useTranslations("studio.nav");
  const tCourses = useTranslations("studio.courses");
  const tHero = useTranslations("learn.hero");
  const { flash, show, dismiss } = useFlash();
  const editor = useSiteEditor(show);
  const { data, draft, editable, dirty, saving, set, liveUrl, previewPath } = editor;
  const unsaved = useUnsavedPage(editable && dirty);
  const kit = useSiteKit();
  const [previewing, setPreviewing] = useState(false);
  const closePreview = useCallback(() => setPreviewing(false), []);

  if (!editor.canRead) return <StudioEmpty icon={Lock} title={t("noAccess")} />;
  if (draft === null || data === null) {
    return editor.error !== null ? (
      <StudioNote
        tone="bad"
        data-testid="site-failed"
        action={
          <StudioButton size="sm" onClick={() => void editor.reload()}>
            {tCourses("retry")}
          </StudioButton>
        }
      >
        {tStudio("failed")}
      </StudioNote>
    ) : (
      <SiteSkeleton />
    );
  }

  const optional = t("optional");
  const fallbackName = data.defaults.brand.name;
  const openPreview = previewPath === null ? undefined : () => setPreviewing(true);

  const line: SaveBarLine | null =
    flash?.variant === "error"
      ? { tone: "bad", text: flash.message }
      : dirty
        ? { tone: "wait", text: t("unsaved") }
        : flash !== null
          ? { tone: "ok", text: flash.message }
          : null;

  const titleOf = (block: SiteBlock) => (block === "brand" ? tStudio("panel.brand") : t(`blocks.${block}.title`));
  const descOf = (block: SiteBlock) =>
    block === "brand" || block === "hero" || block === "about" ? tStudio(`panel.${block}Desc`) : t(`blocks.${block}.desc`);

  return (
    <div data-testid="studio-site">
      <StudioPageHeader title={tNav("lmsSite")} />
      {!editable && <StudioNote className="mb-[14px] md:mb-5">{t("readOnly")}</StudioNote>}

      {/* Phone order: identity, the preview, the words, the rest. From lg up the preview has the end
          column to itself, beside all of them, and stays in view where the window is tall enough. */}
      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)] xl:grid-cols-[minmax(0,1.83fr)_minmax(300px,1fr)]">
        <StudioPanel title={t("blocks.brand.title")} data-testid="site-identity" className="lg:col-start-1">
          <fieldset disabled={!editable} className="grid min-w-0 grid-cols-1 gap-5">
            <StudioField label={t("f.name")}>
              {(field) => (
                <input
                  {...field}
                  maxLength={200}
                  value={draft.brand.name}
                  placeholder={fallbackName}
                  onChange={(e) => set("brand", { name: e.target.value })}
                  className={fieldClass}
                />
              )}
            </StudioField>
            <SiteImageField
              label={t("f.logo")}
              hint={t("hint.url")}
              optional={optional}
              shape="square"
              alt={t("f.logo")}
              value={draft.brand.logo_url}
              onChange={(logo_url) => set("brand", { logo_url })}
            />
            <SiteColorField
              label={t("f.color")}
              hint={t("hint.color")}
              value={draft.brand.color}
              presets={BRAND_PRESETS}
              onChange={(color) => set("brand", { color })}
            />
          </fieldset>
        </StudioPanel>

        <aside className="min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:self-stretch">
          <div className="lg:[@media(min-height:44rem)]:sticky lg:[@media(min-height:44rem)]:top-5">
            <SitePreviewPanel draft={draft} fallbackName={fallbackName} url={liveUrl} onOpenFull={openPreview} />
          </div>
        </aside>

        <StudioPanel title={tStudio("words.title")} data-testid="site-words" className="lg:col-start-1">
          <fieldset disabled={!editable} className="grid min-w-0 grid-cols-1 gap-5">
            <StudioField label={t("f.headline")} hint={t("hint.fallback")}>
              {(field) => (
                <input
                  {...field}
                  maxLength={200}
                  value={draft.hero.title}
                  placeholder={tHero("title", { name: draft.brand.name.trim() || fallbackName })}
                  onChange={(e) => set("hero", { title: e.target.value })}
                  className={fieldClass}
                />
              )}
            </StudioField>
            <StudioField label={tStudio("words.line")} hint={t("hint.fallback")}>
              {(field) => (
                <textarea
                  {...field}
                  rows={2}
                  maxLength={2000}
                  value={draft.hero.subtitle}
                  placeholder={tHero("subtitle")}
                  onChange={(e) => set("hero", { subtitle: e.target.value })}
                  className={textareaFieldClass}
                />
              )}
            </StudioField>
            <SiteImageField
              label={tStudio("words.image")}
              hint={t("hint.url")}
              optional={optional}
              alt={tStudio("words.image")}
              value={draft.hero.image_url}
              onChange={(image_url) => set("hero", { image_url })}
            />
            <StudioField label={tStudio("words.about")} hint={tStudio("words.aboutHint")} optional={optional}>
              {(field) => (
                <textarea
                  {...field}
                  rows={5}
                  maxLength={2000}
                  value={draft.about.body}
                  onChange={(e) => set("about", { body: e.target.value })}
                  className={textareaFieldClass}
                />
              )}
            </StudioField>
          </fieldset>
        </StudioPanel>

        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5 lg:col-start-1">
          <div className="mt-2">
            <StudioHeading>{tStudio("rest.title")}</StudioHeading>
            <p className="text-studio-muted text-[13px] leading-[1.8]">{t("builder.progressHint")}</p>
          </div>
          {PANELS.map(({ group, blocks }) => (
            <section key={group} aria-labelledby={`site-${group}`} className="grid min-w-0 grid-cols-1 gap-2">
              <h2 id={`site-${group}`} className="text-studio-muted px-1 text-[13px] font-bold">
                {t(`builder.group.${group}`)}
              </h2>
              <div className="bg-studio-surface border-studio-rule rounded-studio divide-studio-rule divide-y border">
                {blocks.map((block) => (
                  <StudioDisclosure
                    key={block}
                    row
                    title={titleOf(block)}
                    summary={descOf(block)}
                    aside={<PanelState draft={draft} block={block} />}
                    data-testid={`site-panel-${block}`}
                  >
                    <fieldset disabled={!editable} className="grid min-w-0 grid-cols-1 gap-5">
                      {canHide(block) && (
                        <StudioSwitch
                          checked={visibility(draft, block)}
                          disabled={!editable}
                          onChange={(shown) => set(block, { show: shown } as Partial<LearnSiteContent[BlockKey]>)}
                          label={tStudio("show")}
                          hint={visibility(draft, block) ? undefined : t("builder.sectionHidden")}
                        />
                      )}
                      <SiteBlockFields block={block} draft={draft} defaults={data.defaults} set={set} kit={kit} omit={LEAD} />
                    </fieldset>
                  </StudioDisclosure>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      {editable && (
        <StudioSaveBar line={line}>
          {dirty && (
            <StudioIconButton
              icon={RotateCcw}
              label={t("discard")}
              disabled={saving}
              onClick={() => {
                dismiss();
                editor.discard();
              }}
            />
          )}
          {openPreview && (
            <StudioButton icon={Eye} onClick={openPreview} className="max-sm:flex-1 lg:hidden">
              {t("builder.preview")}
            </StudioButton>
          )}
          <StudioButton
            kind="primary"
            disabled={saving || !dirty}
            onClick={() => void editor.save()}
            className="max-sm:flex-1"
            data-testid="save-site"
          >
            {saving ? t("saving") : t("save")}
          </StudioButton>
        </StudioSaveBar>
      )}

      {previewing && previewPath !== null && (
        <SitePreviewDialog draft={draft} path={previewPath} liveUrl={liveUrl} onClose={closePreview} />
      )}
      {unsaved.dialog}
    </div>
  );
}

function canHide(block: SiteBlock): block is BlockKey {
  return SECTIONS.some((section) => section.key === block && section.toggle === true);
}

/** What a closed panel still says about itself: that visitors do not see it, or how much it holds. */
function PanelState({ draft, block }: { draft: LearnSiteContent; block: SiteBlock }) {
  const t = useTranslations("studio.site");
  if (canHide(block) && !visibility(draft, block)) return <StudioChip dot={false}>{t("hidden")}</StudioChip>;
  const count = SECTIONS.find((section) => section.key === block)?.count?.(draft) ?? 0;
  return count > 0 ? <StudioCount value={count} label={t("items", { count })} /> : null;
}

function SiteSkeleton() {
  return (
    <div data-testid="site-loading" className="grid grid-cols-1 gap-5">
      <StudioSkeleton className="h-10 w-52" />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
        <StudioSkeleton className="rounded-studio h-96 w-full" />
        <StudioSkeleton className="rounded-studio h-80 w-full" />
      </div>
    </div>
  );
}
