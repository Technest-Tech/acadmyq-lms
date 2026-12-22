"use client";

import { Check, ChevronDown, ChevronUp, ImageOff, Image as ImageIcon, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import type {
  SiteColorFieldProps,
  SiteFieldKit,
  SiteImageFieldProps,
  SiteRepeatableProps,
  SiteStringListProps,
} from "@/components/courses/site-block-fields";
import { SOCIALS } from "@/components/courses/site-sections";
import { movedItem } from "@/components/courses/use-course-editor";
import { readableOn } from "@/components/learn/theme";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioField, StudioLines, StudioSwitch, textareaFieldClass } from "../courses/fields";
import { StudioNote } from "../feedback";

/** The studio's controls for the site's shared fields (components/courses/site-block-fields.tsx). */

/** What always reads left to right, in either language: links, numbers, emails. */
export const ltrFieldClass = cn(fieldClass, "[direction:ltr]");

const SOCIAL_NAMES: Record<Exclude<(typeof SOCIALS)[number], "website">, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  youtube: "YouTube",
  tiktok: "TikTok",
  telegram: "Telegram",
  x: "X",
  linkedin: "LinkedIn",
};

const HEX = /^#?([0-9a-f]{6})$/i;

/**
 * The site's colour: ready swatches, any other colour through the system's own picker, and its code
 * for someone who has one. Only a whole code is ever handed on, because the server answers half of
 * one with the platform's default colour.
 */
export function SiteColorField({ label, hint, value, presets, onChange }: SiteColorFieldProps) {
  const t = useTranslations("studio.site.color");
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const current = value.toLowerCase();
  const own = !presets.includes(current);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2" data-testid="site-color">
      <StudioField label={label} hint={hint}>
        {(field) => (
          <div className="grid grid-cols-1 gap-3">
            <div className="-mx-1 flex flex-wrap items-center" role="group" aria-label={label}>
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-label={t(`names.${preset.slice(1)}` as "names.12836a")}
                  aria-pressed={preset === current}
                  onClick={() => onChange(preset)}
                  className="studio-focus studio-press flex size-11 items-center justify-center rounded-full"
                >
                  <span
                    className={cn(
                      "flex size-8 items-center justify-center rounded-full",
                      preset === current && "outline-studio-ink outline-2 outline-offset-2",
                    )}
                    style={{ background: preset, color: readableOn(preset) }}
                  >
                    {preset === current && <Check className="size-4" aria-hidden strokeWidth={2.4} />}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="has-focus-visible:outline-studio-focus border-studio-rule-strong bg-studio-surface text-studio-ink hover:bg-studio-sunken rounded-studio-control relative flex min-h-12 cursor-pointer items-center gap-2.5 border px-3.5 text-sm font-bold has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-disabled:cursor-default has-disabled:opacity-60">
                <span
                  aria-hidden
                  className={cn("size-6 rounded-full", own && "outline-studio-ink outline-2 outline-offset-2")}
                  style={{ background: value }}
                />
                {t("other")}
                <input
                  type="color"
                  value={value}
                  onChange={(e) => onChange(e.target.value)}
                  className="absolute inset-0 size-full cursor-[inherit] opacity-0"
                />
              </label>
              <input
                {...field}
                value={text}
                maxLength={7}
                spellCheck={false}
                autoCapitalize="off"
                aria-label={t("code")}
                aria-invalid={!HEX.test(text)}
                onChange={(e) => {
                  setText(e.target.value);
                  const typed = HEX.exec(e.target.value.trim());
                  if (typed) onChange(`#${typed[1]!.toLowerCase()}`);
                }}
                onBlur={() => setText(value)}
                className={cn(ltrFieldClass, "w-32")}
              />
            </div>
          </div>
        )}
      </StudioField>
    </div>
  );
}

/**
 * A picture given by its link: what the link shows, the link, and what is wrong with it. The server
 * keeps http(s) links only and drops anything else without a word, so the field says it first.
 */
export function SiteImageField({ label, hint, optional, value, onChange, alt, shape = "wide" }: SiteImageFieldProps) {
  const t = useTranslations("studio.site.image");
  const tBuilder = useTranslations("lms.site.builder");
  const [failed, setFailed] = useState<string | null>(null);
  const url = value.trim();
  const usable = /^https?:\/\//i.test(url);
  const broken = usable && failed === url;
  const problem = url !== "" && !usable ? t("notALink") : broken ? t("broken") : null;
  const Empty = broken ? ImageOff : ImageIcon;

  return (
    <StudioField label={label} hint={hint} optional={optional}>
      {(field) => (
        <div className="grid grid-cols-1 gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className={cn(
                "border-studio-rule-strong bg-studio-sunken text-studio-subtle rounded-studio-control flex h-12 shrink-0 items-center justify-center overflow-hidden border",
                shape === "square" ? "w-12" : "w-[72px]",
              )}
            >
              {usable && !broken ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={alt} onError={() => setFailed(url)} className="size-full object-contain" />
              ) : (
                <Empty className="size-5" aria-hidden strokeWidth={1.7} />
              )}
            </span>
            <input
              {...field}
              value={value}
              placeholder="https://"
              inputMode="url"
              aria-invalid={problem !== null}
              onChange={(e) => onChange(e.target.value)}
              className={ltrFieldClass}
            />
            {value !== "" && (
              <StudioIconButton icon={Trash2} label={`${tBuilder("clearImage")}: ${label}`} onClick={() => onChange("")} />
            )}
          </div>
          {problem !== null && (
            <p role="status" className="text-studio-bad text-[13px] leading-[1.7]">
              {problem}
            </p>
          )}
        </div>
      )}
    </StudioField>
  );
}

/** Items in the order the site shows them: each its own small card, with move and delete. */
function SiteRepeater<T>(props: SiteRepeatableProps<T>) {
  const { label, optional, items, onChange, create, addLabel, emptyLabel, max, maxLabel, title, children } = props;
  const t = useTranslations("studio.courses.content");
  const move = (from: number, to: number) => {
    const next = movedItem(items, from, to);
    if (next !== null) onChange(next);
  };

  return (
    <div role="group" aria-label={label ?? addLabel} className="grid min-w-0 grid-cols-1 gap-3">
      {label !== undefined && (
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-studio-ink text-sm font-bold">{label}</span>
          {optional && <span className="text-studio-muted text-[13px]">{optional}</span>}
        </p>
      )}
      {items.length === 0 && (
        <p className="bg-studio-sunken text-studio-muted rounded-studio-control px-4 py-3.5 text-[13px] leading-[1.8]">{emptyLabel}</p>
      )}
      {items.map((item, index) => {
        const name = title(item, index).trim() || `${index + 1}`;
        return (
          <div key={index} className="border-studio-rule rounded-studio-control min-w-0 border" data-testid="site-item">
            <div className="border-studio-rule flex items-center gap-0.5 border-b py-1 ps-4 pe-1.5">
              <span className="text-studio-ink min-w-0 flex-1 truncate text-sm font-bold">{name}</span>
              <StudioIconButton
                icon={ChevronUp}
                label={t("moveUp", { title: name })}
                disabled={index === 0}
                onClick={() => move(index, index - 1)}
                className="disabled:opacity-35"
              />
              <StudioIconButton
                icon={ChevronDown}
                label={t("moveDown", { title: name })}
                disabled={index === items.length - 1}
                onClick={() => move(index, index + 1)}
                className="disabled:opacity-35"
              />
              <StudioIconButton
                icon={Trash2}
                label={t("deleteNamed", { title: name })}
                onClick={() => onChange(items.filter((_, i) => i !== index))}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 p-4">
              {children(item, (patch) => onChange(items.map((row, i) => (i === index ? { ...row, ...patch } : row))), index)}
            </div>
          </div>
        );
      })}
      {items.length >= max ? (
        <p className="text-studio-muted text-[13px]">{maxLabel}</p>
      ) : (
        <StudioButton icon={Plus} size="sm" onClick={() => onChange([...items, create()])} className="justify-self-start">
          {addLabel}
        </StudioButton>
      )}
    </div>
  );
}

function SiteLines({ label, ...list }: SiteStringListProps) {
  const t = useTranslations("studio.courses.sales");
  return <StudioLines label={label} {...list} removeLabel={(n) => `${t("remove", { n })}: ${label}`} />;
}

function SiteGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid min-w-0 grid-cols-1 gap-3">
      <p className="text-studio-ink text-sm font-bold">{label}</p>
      {children}
    </div>
  );
}

const KIT: Omit<SiteFieldKit, "iconLabel" | "socialLabel"> = {
  input: fieldClass,
  ltrInput: ltrFieldClass,
  select: fieldClass,
  textarea: textareaFieldClass,
  Field: ({ label, hint, optional, children }) => (
    <StudioField label={label} hint={hint} optional={optional}>
      {children}
    </StudioField>
  ),
  Group: SiteGroup,
  Toggle: StudioSwitch,
  ImageField: SiteImageField,
  ColorField: SiteColorField,
  StringList: SiteLines,
  RepeatableList: SiteRepeater,
  Note: ({ children }) => <StudioNote>{children}</StudioNote>,
};

/** The kit with its names in the page's language. The controls keep one identity between renders. */
export function useSiteKit(): SiteFieldKit {
  const t = useTranslations("studio.site");
  return {
    ...KIT,
    iconLabel: (icon) => t(`icons.${icon}`),
    socialLabel: (network) => (network === "website" ? t("otherSite") : SOCIAL_NAMES[network]),
  };
}
