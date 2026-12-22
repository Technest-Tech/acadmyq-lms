"use client";

import { useTranslations } from "next-intl";
import { Children, type ComponentType, type ReactNode } from "react";
import {
  BRAND_PRESETS,
  CAPS,
  ICONS,
  SOCIALS,
  type SiteBlock,
  type SiteSetter,
} from "@/components/courses/site-sections";
import type { LearnSiteContent } from "@/lib/learn-api";

/**
 * Every field of the public site, once, whoever draws it (docs/lms/09).
 *
 * The school's builder and the studio's page ask for the same things and store them in the same
 * document, so WHAT is asked, its words, its limits and where it is written live here, and HOW a
 * control looks is the `kit` each screen passes in. A field added here appears in both.
 */

/** What a control takes from the field that names it. Empty where the field wraps it in a label. */
export interface SiteControlProps {
  id?: string;
  "aria-describedby"?: string;
}

interface Labelled {
  label: string;
  hint?: string;
  optional?: string;
}

export interface SiteImageFieldProps extends Labelled {
  value: string;
  onChange: (value: string) => void;
  alt: string;
  shape?: "square" | "wide";
}

export interface SiteColorFieldProps extends Labelled {
  value: string;
  presets: string[];
  onChange: (value: string) => void;
}

export interface SiteStringListProps extends Labelled {
  items: string[];
  onChange: (items: string[]) => void;
  addLabel: string;
  placeholder: string;
  max: number;
  maxLabel: string;
}

export interface SiteRepeatableProps<T> extends Partial<Labelled> {
  items: T[];
  onChange: (items: T[]) => void;
  create: () => T;
  addLabel: string;
  emptyLabel: string;
  max: number;
  maxLabel: string;
  title: (item: T, index: number) => string;
  children: (item: T, update: (patch: Partial<T>) => void, index: number) => ReactNode;
}

export interface SiteFieldKit {
  input: string;
  /** The same input for what always reads left to right: a link, a phone number, an email. */
  ltrInput: string;
  select: string;
  textarea: string;
  /** A label, its one control and a hint. `minor`: one of a row of small ones (the social links). */
  Field: ComponentType<Labelled & { minor?: boolean; children: (control: SiteControlProps) => ReactNode }>;
  /** Several controls under one name. */
  Group: ComponentType<{ label: string; children: ReactNode }>;
  Toggle: ComponentType<{ label: string; checked: boolean; onChange: (checked: boolean) => void }>;
  ImageField: ComponentType<SiteImageFieldProps>;
  ColorField: ComponentType<SiteColorFieldProps>;
  StringList: ComponentType<SiteStringListProps>;
  RepeatableList: <T>(props: SiteRepeatableProps<T>) => ReactNode;
  Note: ComponentType<{ children: ReactNode }>;
  iconLabel: (icon: (typeof ICONS)[number]) => string;
  socialLabel: (network: (typeof SOCIALS)[number]) => string;
}

/** The fields a screen may keep somewhere else and leave out of their section. */
export type SiteLeadField =
  | "brand.name"
  | "brand.color"
  | "brand.logo_url"
  | "hero.title"
  | "hero.subtitle"
  | "hero.image_url"
  | "about.body";

/** Two fields side by side where there is room; one left alone takes the whole line. */
function Pair({ children }: { children: ReactNode }) {
  return Children.toArray(children).length > 1 ? (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
  ) : (
    <>{children}</>
  );
}

export function SiteBlockFields({
  block,
  draft,
  defaults,
  set,
  kit,
  omit,
}: {
  block: SiteBlock;
  draft: LearnSiteContent;
  /** What an empty field falls back to, as the server sent it. */
  defaults: LearnSiteContent;
  set: SiteSetter;
  kit: SiteFieldKit;
  omit?: readonly SiteLeadField[];
}) {
  const t = useTranslations("lms.site");
  const { Field } = kit;
  const fallbackHint = t("hint.fallback");
  const shows = (field: SiteLeadField) => omit === undefined || !omit.includes(field);

  switch (block) {
    // ── Brand ──
    case "brand":
      return (
        <>
          <Pair>
            {shows("brand.name") && (
              <Field label={t("f.name")} hint={fallbackHint}>
                {(control) => (
                  <input
                    {...control}
                    className={kit.input}
                    value={draft.brand.name}
                    placeholder={defaults.brand.name}
                    onChange={(e) => set("brand", { name: e.target.value })}
                  />
                )}
              </Field>
            )}
            <Field label={t("f.tagline")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.brand.tagline}
                  onChange={(e) => set("brand", { tagline: e.target.value })}
                />
              )}
            </Field>
          </Pair>
          {shows("brand.color") && (
            <kit.ColorField
              label={t("f.color")}
              hint={t("hint.color")}
              value={draft.brand.color}
              presets={BRAND_PRESETS}
              onChange={(color) => set("brand", { color })}
            />
          )}
          <Pair>
            {shows("brand.logo_url") && (
              <kit.ImageField
                label={t("f.logo")}
                hint={t("hint.url")}
                optional={t("optional")}
                value={draft.brand.logo_url}
                alt={t("f.logo")}
                onChange={(logo_url) => set("brand", { logo_url })}
              />
            )}
            <kit.ImageField
              label={t("f.logoMark")}
              hint={t("hint.logoMark")}
              optional={t("optional")}
              value={draft.brand.logo_mark_url ?? ""}
              shape="square"
              alt={t("f.logoMark")}
              onChange={(logo_mark_url) => set("brand", { logo_mark_url })}
            />
          </Pair>
          <kit.ImageField
            label={t("f.favicon")}
            hint={t("hint.favicon")}
            optional={t("optional")}
            value={draft.brand.favicon_url ?? ""}
            shape="square"
            alt={t("f.favicon")}
            onChange={(favicon_url) => set("brand", { favicon_url })}
          />
        </>
      );

    // ── Hero ──
    case "hero":
      return (
        <>
          <Field label={t("f.heroStyle")}>
            {(control) => (
              <select
                {...control}
                className={kit.select}
                value={draft.brand.hero_style}
                onChange={(e) =>
                  set("brand", {
                    hero_style: e.target.value as LearnSiteContent["brand"]["hero_style"],
                  })
                }
              >
                <option value="gradient">{t("f.heroStyleGradient")}</option>
                <option value="image">{t("f.heroStyleImage")}</option>
                <option value="plain">{t("f.heroStylePlain")}</option>
              </select>
            )}
          </Field>
          <Field label={t("f.eyebrow")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.hero.eyebrow}
                onChange={(e) => set("hero", { eyebrow: e.target.value })}
              />
            )}
          </Field>
          {shows("hero.title") && (
            <Field label={t("f.headline")} hint={fallbackHint}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.hero.title}
                  onChange={(e) => set("hero", { title: e.target.value })}
                />
              )}
            </Field>
          )}
          {shows("hero.subtitle") && (
            <Field label={t("f.subtitle")} hint={fallbackHint}>
              {(control) => (
                <textarea
                  {...control}
                  className={kit.textarea}
                  rows={3}
                  value={draft.hero.subtitle}
                  onChange={(e) => set("hero", { subtitle: e.target.value })}
                />
              )}
            </Field>
          )}
          {shows("hero.image_url") && (
            <kit.ImageField
              label={t("f.image")}
              hint={t("hint.url")}
              optional={t("optional")}
              value={draft.hero.image_url}
              alt={t("f.image")}
              onChange={(image_url) => set("hero", { image_url })}
            />
          )}
          <Pair>
            <Field label={t("f.primaryCta")}>
              {(control) => (
                <select
                  {...control}
                  className={kit.select}
                  value={draft.hero.primary_cta}
                  onChange={(e) =>
                    set("hero", {
                      primary_cta: e.target.value as LearnSiteContent["hero"]["primary_cta"],
                    })
                  }
                >
                  <option value="browse">{t("f.ctaBrowse")}</option>
                  <option value="redeem">{t("f.ctaRedeem")}</option>
                  <option value="contact">{t("f.ctaContact")}</option>
                  <option value="booking">{t("f.ctaBooking")}</option>
                </select>
              )}
            </Field>
            <Field label={t("f.ctaLabel")} hint={fallbackHint} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.hero.cta_label ?? ""}
                  onChange={(e) => set("hero", { cta_label: e.target.value })}
                />
              )}
            </Field>
          </Pair>
          <kit.StringList
            label={t("f.badges")}
            hint={fallbackHint}
            items={draft.hero.badges}
            onChange={(badges) => set("hero", { badges })}
            addLabel={t("add.badge")}
            placeholder={t("f.badgePlaceholder")}
            max={CAPS.badges}
            maxLabel={t("max")}
          />
        </>
      );

    // ── Numbers ──
    case "stats":
      return (
        <kit.RepeatableList
          items={draft.stats.items}
          onChange={(items) => set("stats", { items })}
          create={() => ({ value: "", label: "" })}
          addLabel={t("add.stat")}
          emptyLabel={t("empty.stats")}
          max={CAPS.stats}
          maxLabel={t("max")}
          title={(item) => item.label}
        >
          {(item, update) => (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
              <Field label={t("f.value")}>
                {(control) => (
                  <input
                    {...control}
                    className={kit.input}
                    value={item.value}
                    onChange={(e) => update({ value: e.target.value })}
                  />
                )}
              </Field>
              <Field label={t("f.label")}>
                {(control) => (
                  <input
                    {...control}
                    className={kit.input}
                    value={item.label}
                    onChange={(e) => update({ label: e.target.value })}
                  />
                )}
              </Field>
            </div>
          )}
        </kit.RepeatableList>
      );

    // ── Why learn here ──
    case "features":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.features.heading}
                onChange={(e) => set("features", { heading: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("f.subheading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.features.subheading}
                onChange={(e) => set("features", { subheading: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            items={draft.features.items}
            onChange={(items) => set("features", { items })}
            create={() => ({ icon: "sparkles", title: "", body: "" })}
            addLabel={t("add.feature")}
            emptyLabel={t("empty.features")}
            max={CAPS.features}
            maxLabel={t("max")}
            title={(item) => item.title}
          >
            {(item, update) => (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_1fr]">
                  <Field label={t("f.icon")}>
                    {(control) => (
                      <select
                        {...control}
                        className={kit.select}
                        value={item.icon}
                        onChange={(e) => update({ icon: e.target.value })}
                      >
                        {ICONS.map((icon) => (
                          <option key={icon} value={icon}>
                            {kit.iconLabel(icon)}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <Field label={t("f.itemTitle")}>
                    {(control) => (
                      <input
                        {...control}
                        className={kit.input}
                        value={item.title}
                        onChange={(e) => update({ title: e.target.value })}
                      />
                    )}
                  </Field>
                </div>
                <Field label={t("f.body")}>
                  {(control) => (
                    <textarea
                      {...control}
                      className={kit.textarea}
                      rows={2}
                      value={item.body}
                      onChange={(e) => update({ body: e.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── How it works ──
    case "steps":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.steps.heading}
                onChange={(e) => set("steps", { heading: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            items={draft.steps.items}
            onChange={(items) => set("steps", { items })}
            create={() => ({ title: "", body: "" })}
            addLabel={t("add.step")}
            emptyLabel={t("empty.steps")}
            max={CAPS.steps}
            maxLabel={t("max")}
            title={(item) => item.title}
          >
            {(item, update) => (
              <>
                <Field label={t("f.itemTitle")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.input}
                      value={item.title}
                      onChange={(e) => update({ title: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("f.body")}>
                  {(control) => (
                    <textarea
                      {...control}
                      className={kit.textarea}
                      rows={2}
                      value={item.body}
                      onChange={(e) => update({ body: e.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── About ──
    case "about":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.about.heading}
                onChange={(e) => set("about", { heading: e.target.value })}
              />
            )}
          </Field>
          {shows("about.body") && (
            <Field label={t("f.body")} hint={fallbackHint}>
              {(control) => (
                <textarea
                  {...control}
                  className={kit.textarea}
                  rows={5}
                  value={draft.about.body}
                  onChange={(e) => set("about", { body: e.target.value })}
                />
              )}
            </Field>
          )}
          <kit.ImageField
            label={t("f.image")}
            hint={t("hint.url")}
            optional={t("optional")}
            value={draft.about.image_url}
            alt={t("f.image")}
            onChange={(image_url) => set("about", { image_url })}
          />
          {/* These two appear ONLY on the About page, which is what stops it being a second copy
              of the home page (docs/lms/09 §6). Left blank, neither block is drawn at all. */}
          <Field label={t("f.mission")} hint={t("hint.aboutOnly")} optional={t("optional")}>
            {(control) => (
              <textarea
                {...control}
                className={kit.textarea}
                rows={4}
                value={draft.about.mission ?? ""}
                onChange={(e) => set("about", { mission: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("f.approach")} hint={t("hint.aboutOnly")} optional={t("optional")}>
            {(control) => (
              <textarea
                {...control}
                className={kit.textarea}
                rows={4}
                value={draft.about.approach ?? ""}
                onChange={(e) => set("about", { approach: e.target.value })}
              />
            )}
          </Field>
          <kit.StringList
            label={t("f.points")}
            optional={t("optional")}
            items={draft.about.points}
            onChange={(points) => set("about", { points })}
            addLabel={t("add.point")}
            placeholder={t("f.pointPlaceholder")}
            max={CAPS.points}
            maxLabel={t("max")}
          />
        </>
      );

    // ── Teachers ──
    case "instructors":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.instructors.heading}
                onChange={(e) => set("instructors", { heading: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            items={draft.instructors.items}
            onChange={(items) => set("instructors", { items })}
            create={() => ({
              name: "",
              role: "",
              bio: "",
              photo_url: "",
              expertise: "",
              link_url: "",
            })}
            addLabel={t("add.instructor")}
            emptyLabel={t("empty.instructors")}
            max={CAPS.instructors}
            maxLabel={t("max")}
            title={(item) => item.name}
          >
            {(item, update) => (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label={t("f.personName")}>
                    {(control) => (
                      <input
                        {...control}
                        className={kit.input}
                        value={item.name}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={t("f.role")} optional={t("optional")}>
                    {(control) => (
                      <input
                        {...control}
                        className={kit.input}
                        value={item.role}
                        onChange={(e) => update({ role: e.target.value })}
                      />
                    )}
                  </Field>
                </div>
                <kit.ImageField
                  label={t("f.photo")}
                  hint={t("hint.url")}
                  optional={t("optional")}
                  value={item.photo_url}
                  shape="square"
                  alt={item.name || t("f.photo")}
                  onChange={(photo_url) => update({ photo_url })}
                />
                <Field label={t("f.bio")} optional={t("optional")}>
                  {(control) => (
                    <textarea
                      {...control}
                      className={kit.textarea}
                      rows={2}
                      value={item.bio}
                      onChange={(e) => update({ bio: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("f.expertise")} hint={t("hint.expertise")} optional={t("optional")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.input}
                      value={item.expertise ?? ""}
                      onChange={(e) => update({ expertise: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("f.personLink")} optional={t("optional")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.ltrInput}
                      value={item.link_url ?? ""}
                      placeholder="https://…"
                      onChange={(e) => update({ link_url: e.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── Reviews ──
    case "testimonials":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.testimonials.heading}
                onChange={(e) => set("testimonials", { heading: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            items={draft.testimonials.items}
            onChange={(items) => set("testimonials", { items })}
            create={() => ({ name: "", role: "", quote: "", photo_url: "", rating: 5 })}
            addLabel={t("add.testimonial")}
            emptyLabel={t("empty.testimonials")}
            max={CAPS.testimonials}
            maxLabel={t("max")}
            title={(item) => item.name}
          >
            {(item, update) => (
              <>
                <Field label={t("f.quote")}>
                  {(control) => (
                    <textarea
                      {...control}
                      className={kit.textarea}
                      rows={3}
                      value={item.quote}
                      onChange={(e) => update({ quote: e.target.value })}
                    />
                  )}
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_80px]">
                  <Field label={t("f.personName")}>
                    {(control) => (
                      <input
                        {...control}
                        className={kit.input}
                        value={item.name}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={t("f.role")} optional={t("optional")}>
                    {(control) => (
                      <input
                        {...control}
                        className={kit.input}
                        value={item.role}
                        onChange={(e) => update({ role: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label={t("f.rating")}>
                    {(control) => (
                      <select
                        {...control}
                        className={kit.select}
                        value={String(item.rating)}
                        onChange={(e) => update({ rating: Number(e.target.value) })}
                      >
                        {[5, 4, 3, 2, 1, 0].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                </div>
                <kit.ImageField
                  label={t("f.photo")}
                  hint={t("hint.url")}
                  optional={t("optional")}
                  value={item.photo_url}
                  shape="square"
                  alt={item.name || t("f.photo")}
                  onChange={(photo_url) => update({ photo_url })}
                />
              </>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── FAQ ──
    case "faq":
      return (
        <>
          <Field label={t("f.heading")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.faq.heading}
                onChange={(e) => set("faq", { heading: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            items={draft.faq.items}
            onChange={(items) => set("faq", { items })}
            create={() => ({ q: "", a: "" })}
            addLabel={t("add.faq")}
            emptyLabel={t("empty.faq")}
            max={CAPS.faq}
            maxLabel={t("max")}
            title={(item) => item.q}
          >
            {(item, update) => (
              <>
                <Field label={t("f.question")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.input}
                      value={item.q}
                      onChange={(e) => update({ q: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("f.answer")}>
                  {(control) => (
                    <textarea
                      {...control}
                      className={kit.textarea}
                      rows={3}
                      value={item.a}
                      onChange={(e) => update({ a: e.target.value })}
                    />
                  )}
                </Field>
              </>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── Closing CTA ──
    case "cta":
      return (
        <>
          <Field label={t("f.headline")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.cta.title}
                onChange={(e) => set("cta", { title: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("f.subtitle")} hint={fallbackHint}>
            {(control) => (
              <textarea
                {...control}
                className={kit.textarea}
                rows={2}
                value={draft.cta.subtitle}
                onChange={(e) => set("cta", { subtitle: e.target.value })}
              />
            )}
          </Field>
          <Pair>
            <Field label={t("f.buttonLabel")} hint={fallbackHint}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.cta.button_label}
                  onChange={(e) => set("cta", { button_label: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("f.buttonHref")} hint={t("hint.ctaHref")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.ltrInput}
                  value={draft.cta.button_href}
                  placeholder="https://…"
                  onChange={(e) => set("cta", { button_href: e.target.value })}
                />
              )}
            </Field>
          </Pair>
        </>
      );

    // ── Contact ──
    case "contact":
      return (
        <>
          <Pair>
            <Field label={t("f.whatsapp")} hint={t("hint.whatsapp")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.ltrInput}
                  value={draft.contact.whatsapp}
                  placeholder="201234567890"
                  onChange={(e) => set("contact", { whatsapp: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("f.phone")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.ltrInput}
                  value={draft.contact.phone}
                  onChange={(e) => set("contact", { phone: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("f.email")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.ltrInput}
                  type="email"
                  value={draft.contact.email}
                  onChange={(e) => set("contact", { email: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("f.address")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.contact.address}
                  onChange={(e) => set("contact", { address: e.target.value })}
                />
              )}
            </Field>
          </Pair>
          <Field label={t("f.hours")} hint={t("hint.hours")} optional={t("optional")}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.contact.hours ?? ""}
                onChange={(e) => set("contact", { hours: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("f.mapUrl")} hint={t("hint.map")} optional={t("optional")}>
            {(control) => (
              <input
                {...control}
                className={kit.ltrInput}
                value={draft.contact.map_url}
                placeholder="https://www.google.com/maps/embed?…"
                onChange={(e) => set("contact", { map_url: e.target.value })}
              />
            )}
          </Field>
          <kit.Group label={t("f.socials")}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SOCIALS.map((network) => (
                <Field key={network} label={kit.socialLabel(network)} minor>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.ltrInput}
                      value={draft.contact.socials?.[network] ?? ""}
                      placeholder="https://…"
                      onChange={(e) =>
                        set("contact", {
                          socials: { ...draft.contact.socials, [network]: e.target.value },
                        })
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
          </kit.Group>
        </>
      );

    // ── Footer ──
    case "footer":
      return (
        <>
          <Field label={t("f.note")} optional={t("optional")}>
            {(control) => (
              <textarea
                {...control}
                className={kit.textarea}
                rows={3}
                value={draft.footer.note}
                onChange={(e) => set("footer", { note: e.target.value })}
              />
            )}
          </Field>
          <kit.RepeatableList
            label={t("f.links")}
            optional={t("optional")}
            items={draft.footer.links}
            onChange={(links) => set("footer", { links })}
            create={() => ({ label: "", href: "" })}
            addLabel={t("add.link")}
            emptyLabel={t("empty.links")}
            max={CAPS.links}
            maxLabel={t("max")}
            title={(item) => item.label}
          >
            {(item, update) => (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label={t("f.linkLabel")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.input}
                      value={item.label}
                      onChange={(e) => update({ label: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={t("f.linkHref")}>
                  {(control) => (
                    <input
                      {...control}
                      className={kit.ltrInput}
                      value={item.href}
                      placeholder="https://…"
                      onChange={(e) => update({ href: e.target.value })}
                    />
                  )}
                </Field>
              </div>
            )}
          </kit.RepeatableList>
        </>
      );

    // ── Pages & SEO ──
    case "pages":
      return (
        <div className="space-y-2">
          {(
            [
              ["about", t("f.pageAbout")],
              ["faq", t("f.pageFaq")],
              ["contact", t("f.pageContact")],
            ] as const
          ).map(([key, label]) => (
            <kit.Toggle
              key={key}
              label={label}
              checked={draft.pages[key]}
              onChange={(value) => set("pages", { [key]: value })}
            />
          ))}
        </div>
      );

    case "seo":
      return (
        <>
          <Field label={t("f.seoTitle")} hint={fallbackHint}>
            {(control) => (
              <input
                {...control}
                className={kit.input}
                value={draft.seo.title}
                onChange={(e) => set("seo", { title: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("f.seoDescription")} hint={fallbackHint}>
            {(control) => (
              <textarea
                {...control}
                className={kit.textarea}
                rows={2}
                value={draft.seo.description}
                onChange={(e) => set("seo", { description: e.target.value })}
              />
            )}
          </Field>
          <kit.ImageField
            label={t("f.ogImage")}
            hint={t("hint.url")}
            optional={t("optional")}
            value={draft.seo.og_image_url}
            alt={t("f.ogImage")}
            onChange={(og_image_url) => set("seo", { og_image_url })}
          />
        </>
      );

    // ── Legal & trust (docs/lms/10 §6) ──
    case "legal":
      return (
        <>
          <Pair>
            <Field label={t("f.businessName")} hint={t("hint.businessName")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.legal.business_name}
                  onChange={(e) => set("legal", { business_name: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("f.legalUpdated")} optional={t("optional")}>
              {(control) => (
                <input
                  {...control}
                  className={kit.input}
                  value={draft.legal.updated_at}
                  placeholder={t("hint.legalUpdated")}
                  onChange={(e) => set("legal", { updated_at: e.target.value })}
                />
              )}
            </Field>
          </Pair>

          {/* Blank is a legitimate answer: the site renders a complete default policy in the
              visitor's language, so an empty box is "use the standard one", not "no policy". */}
          {(
            [
              ["terms", t("f.legalTerms")],
              ["refund", t("f.legalRefund")],
              ["privacy", t("f.legalPrivacy")],
            ] as const
          ).map(([key, label]) => (
            <Field key={key} label={label} hint={t("hint.legalFallback")}>
              {(control) => (
                <textarea
                  {...control}
                  className={kit.textarea}
                  rows={8}
                  value={draft.legal[key]}
                  onChange={(e) => set("legal", { [key]: e.target.value })}
                />
              )}
            </Field>
          ))}

          <kit.Note>{t("hint.legalResponsibility")}</kit.Note>
        </>
      );
  }
}
