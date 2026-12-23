"use client";

import { ArrowRight, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { designByNumber, type CertLang } from "@/components/certificates/certificate-designs";
import { composeCertificate, COURSE_TOKEN } from "@/components/certificates/compose";
import { ScaledCertificate } from "@/components/certificates/editor-fields";
import { printImages, type PrintImages } from "@/components/certificates/print-images";
import { PrintedCertificate, serialLine } from "@/components/certificates/printed";
import { BRAND_PRESETS } from "@/components/courses/site-sections";
import { useCertificateSettings, type CertificateDraft } from "@/components/courses/use-certificate-settings";
import { useFlash } from "@/components/courses/use-flash";
import { certificateDate } from "@/components/learn/use-certificate";
import type { CertificatePrint } from "@/lib/learn-api";
import type {
  CertificateChoice,
  CertificateMode,
  CertificateReady,
  CertificateTextField,
} from "@/lib/studio-api";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioField, StudioSwitch, textareaFieldClass } from "../courses/fields";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioSaveBar, type SaveBarLine } from "../save-bar";
import { StudioSegmented } from "../segmented";
import { SiteColorField } from "../site/site-fields";
import { useUnsavedPage } from "../unsaved";
import { DesignPicker } from "./design-picker";
import { CertificateLanguage } from "./language";
import { PictureField } from "./picture-field";

/** The longest each may be, as the server has it. */
const MAX: Record<CertificateTextField, number> = {
  title: 80,
  presentation: 160,
  body: 400,
  signer_name: 80,
  signer_title: 80,
  signer2_name: 80,
  signer2_title: 80,
};

/**
 * `/lms/certificates/design`: what the certificate of each course looks like and who gets one. One choice
 * for the site, and a course that differs from it or gives none. The certificate is drawn as it is
 * typed, by the same drawing the learner downloads.
 */
export function StudioCertificateDesignScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  return can("course.manage") ? <Settings /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

function Top() {
  const t = useTranslations("studio");
  return (
    <>
      <StudioButton kind="quiet" size="sm" icon={ArrowRight} href="/lms/certificates" className="mb-2 ltr:[&_svg]:rotate-180">
        {t("nav.lmsCertificates")}
      </StudioButton>
      <StudioPageHeader title={t("certificates.title")} subtitle={t("certificates.subtitle")} />
    </>
  );
}

function Settings() {
  const t = useTranslations("studio.certificates");
  const tCourses = useTranslations("studio.courses");
  const locale = useLocale();
  const editor = useCertificateSettings({ enabled: true });
  const { settings, draft, scope, course } = editor;
  const { flash, show, dismiss } = useFlash();
  const unsaved = useUnsavedPage(editor.dirty);
  const [lang, setLang] = useState<CertLang>(locale === "ar" ? "ar" : "en");
  /** Pictures on their way: a save now would leave them out. */
  const [uploading, setUploading] = useState(0);
  const onBusy = (busy: boolean) => setUploading((n) => Math.max(0, n + (busy ? 1 : -1)));

  const sampleTitle = course?.title ?? settings?.courses[0]?.title ?? t("sample.course");
  const print = useMemo(
    () => (draft === null || settings === null ? null : composeCertificate(draft.choice, settings.defaults, sampleTitle)),
    [draft, settings, sampleTitle],
  );

  if (settings === null || draft === null || print === null) {
    return (
      <div data-testid="studio-certificate-design">
        <Top />
        {editor.failed ? (
          <StudioNote
            tone="bad"
            action={
              <StudioButton size="sm" onClick={editor.reload}>
                {tCourses("retry")}
              </StudioButton>
            }
          >
            {t("loadFailed")}
          </StudioNote>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
            <StudioSkeleton className="rounded-studio h-96 w-full" />
            <StudioSkeleton className="rounded-studio h-72 w-full" />
          </div>
        )}
      </div>
    );
  }

  const { choice, mode } = draft;
  const given = scope === "site" ? choice.enabled : mode !== "OFF";
  const editable = scope === "site" || mode === "OWN";

  const line: SaveBarLine | null =
    flash?.variant === "error"
      ? { tone: "bad", text: flash.message }
      : editor.dirty
        ? { tone: "wait", text: t("unsaved") }
        : flash !== null
          ? { tone: "ok", text: flash.message }
          : null;

  return (
    <div data-testid="studio-certificate-design">
      <Top />

      {/* Phone order: which course, the certificate, then what is on it. From lg up the certificate has
          the end column to itself and stays in view where the window is tall enough. */}
      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(320px,1fr)]">
        <StudioPanel title={t("scope.title")} data-testid="certificate-scope" className="lg:col-start-1">
          <Scope editor={editor} settings={settings} draft={draft} />
        </StudioPanel>

        <aside className="min-w-0 lg:col-start-2 lg:row-span-6 lg:row-start-1 lg:self-stretch">
          <div className="lg:[@media(min-height:44rem)]:sticky lg:[@media(min-height:44rem)]:top-5">
            <Preview print={print} verifyUrl={settings.defaults.verify_url} given={given} lang={lang} onLang={setLang} course={sampleTitle} />
          </div>
        </aside>

        {given && editable && (
          <>
            <StudioPanel title={t("design.title")} className="lg:col-start-1">
              <div className="grid grid-cols-1 gap-5">
                <DesignPicker
                  numbers={settings.designs}
                  value={choice.design}
                  onChange={(design) => editor.setChoice({ design })}
                  content={print.content}
                  verifyUrl={settings.defaults.verify_url}
                  lang={lang}
                  recipientName={t("sample.learner")}
                />
                <Colour choice={choice} ready={settings.defaults} onChange={(color) => editor.setChoice({ color })} />
              </div>
            </StudioPanel>

            <StudioPanel
              title={t("text.title")}
              aside={<CertificateLanguage lang={lang} onLang={setLang} />}
              data-testid="certificate-words"
              className="lg:col-start-1"
            >
              <Words choice={choice} ready={settings.defaults} lang={lang} onText={editor.setText} />
            </StudioPanel>

            <StudioPanel
              title={t("signatures.title")}
              aside={<CertificateLanguage lang={lang} onLang={setLang} />}
              data-testid="certificate-signatures"
              className="lg:col-start-1"
            >
              <Signatures
                key={scope}
                choice={choice}
                ready={settings.defaults}
                lang={lang}
                onText={editor.setText}
                onChoice={editor.setChoice}
                onBusy={onBusy}
              />
            </StudioPanel>

            <StudioPanel title={t("logo.title")} data-testid="certificate-logo" className="lg:col-start-1">
              <Logo choice={choice} ready={settings.defaults} onChoice={editor.setChoice} onBusy={onBusy} />
            </StudioPanel>

            <StudioPanel title={t("terms.title")} data-testid="certificate-terms" className="lg:col-start-1">
              <Terms key={scope} choice={choice} onChoice={editor.setChoice} />
            </StudioPanel>
          </>
        )}
      </div>

      <StudioSaveBar line={line}>
        {editor.dirty && (
          <StudioIconButton
            icon={RotateCcw}
            label={t("discard")}
            disabled={editor.saving}
            onClick={() => {
              dismiss();
              editor.discard();
            }}
          />
        )}
        <StudioButton
          kind="primary"
          disabled={!editor.dirty || editor.saving || uploading > 0}
          onClick={async () => {
            dismiss();
            const ok = await editor.save();
            show(ok ? "success" : "error", t(ok ? "saved" : "saveFailed"));
          }}
          className="max-sm:flex-1"
          data-testid="save-certificates"
        >
          {t(editor.saving ? "saving" : "save")}
        </StudioButton>
      </StudioSaveBar>
      {unsaved.dialog}
    </div>
  );
}

/** Which certificate is on the screen, and what a course does about its own. */
function Scope({
  editor,
  settings,
  draft,
}: {
  editor: ReturnType<typeof useCertificateSettings>;
  settings: NonNullable<ReturnType<typeof useCertificateSettings>["settings"]>;
  draft: CertificateDraft;
}) {
  const t = useTranslations("studio.certificates.scope");
  const { scope, course } = editor;
  const differs = { SITE: null, OWN: t("own"), OFF: t("off") };
  return (
    <div className="grid grid-cols-1 gap-4">
      <StudioField label={t("label")} hint={scope === "site" ? t("siteHint") : undefined}>
        {(field) => (
          <select {...field} value={scope} onChange={(e) => editor.setScope(e.target.value)} className={fieldClass}>
            <option value="site">{t("site")}</option>
            {settings.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {[c.title, differs[c.mode]].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        )}
      </StudioField>
      {course === null ? (
        <StudioSwitch
          checked={draft.choice.enabled}
          onChange={(enabled) => editor.setChoice({ enabled })}
          label={t("give")}
          hint={t(draft.choice.enabled ? "giveHint" : "stoppedHint")}
        />
      ) : (
        <>
          <StudioSegmented<CertificateMode>
            label={t("modeLabel")}
            value={draft.mode}
            onChange={editor.setMode}
            options={[
              { value: "SITE", label: t("likeSite") },
              { value: "OWN", label: t("own") },
              { value: "OFF", label: t("off") },
            ]}
            className="justify-self-start"
          />
          <p className="text-studio-muted text-[13px] leading-[1.8]" data-testid="certificate-mode-hint">
            {draft.mode === "SITE"
              ? t(settings.site.enabled ? "followsHint" : "followsStoppedHint")
              : t(draft.mode === "OWN" ? "ownHint" : "offHint")}
          </p>
        </>
      )}
    </div>
  );
}

/** The certificate as a learner would get it, with a made-up name on it. */
function Preview({
  print,
  verifyUrl,
  given,
  lang,
  onLang,
  course,
}: {
  print: CertificatePrint;
  verifyUrl: string | null;
  given: boolean;
  lang: CertLang;
  onLang: (lang: CertLang) => void;
  course: string;
}) {
  const t = useTranslations("studio.certificates");
  const [images, setImages] = useState<PrintImages>({});
  const [read, setRead] = useState(false);
  const { logo_url: logo, signature_urls: [first, second] } = print;
  useEffect(() => {
    let current = true;
    setRead(false);
    void printImages({ logo_url: logo, signature_urls: [first, second] }).then((next) => {
      if (!current) return;
      setImages(next);
      setRead(true);
    });
    return () => {
      current = false;
    };
  }, [logo, first, second]);
  const [today] = useState(() => new Intl.DateTimeFormat("en-CA").format(new Date()));

  return (
    <StudioPanel title={t("preview.title")} aside={<CertificateLanguage lang={lang} onLang={onLang} />} data-testid="certificate-preview">
      {given ? (
        <>
          <ScaledCertificate className="border-studio-rule-strong border">
            <PrintedCertificate
              print={print}
              verifyUrl={verifyUrl}
              recipientName={t("sample.learner")}
              dateLabel={certificateDate(today, lang)}
              lang={lang}
              courseTitle={course}
              serialLabel={serialLine(lang, "C-XXXX-XXXX-XXXX")}
              {...images}
            />
          </ScaledCertificate>
          <p className="text-studio-muted mt-3 text-[13px] leading-[1.7]">{t("preview.hint")}</p>
          {logo !== null && read && !images.logoDataUrl && (
            <StudioNote tone="wait" className="mt-3" data-testid="logo-unreadable">
              {t("logo.unreadable")}
            </StudioNote>
          )}
        </>
      ) : (
        <p className="bg-studio-sunken text-studio-muted rounded-studio-control px-4 py-3.5 text-[13px] leading-[1.8]">{t("preview.none")}</p>
      )}
    </StudioPanel>
  );
}

function Colour({
  choice,
  ready,
  onChange,
}: {
  choice: CertificateChoice;
  ready: CertificateReady;
  onChange: (color: string | null) => void;
}) {
  const t = useTranslations("studio.certificates.color");
  return (
    <div className="border-studio-rule grid grid-cols-1 gap-2 border-t pt-2">
      <StudioSwitch
        checked={choice.color === null}
        onChange={(site) => onChange(site ? null : ready.color)}
        label={t("site")}
        hint={t("siteHint")}
      />
      {choice.color !== null && (
        <SiteColorField
          label={t("label")}
          hint={designByNumber(choice.design).ground === "dark" ? t("darkHint") : undefined}
          value={choice.color}
          presets={BRAND_PRESETS}
          onChange={onChange}
        />
      )}
    </div>
  );
}

interface WordsProps {
  choice: CertificateChoice;
  ready: CertificateReady;
  lang: CertLang;
  onText: (field: CertificateTextField, lang: CertLang, words: string) => void;
}

/** One line of the certificate in the language chosen. Empty, it shows what is printed in its place. */
function Line({ field, label, placeholder, choice, lang, onText }: Omit<WordsProps, "ready"> & { field: CertificateTextField; label: string; placeholder?: string }) {
  return (
    <StudioField label={label}>
      {(props) => (
        <input
          {...props}
          dir={lang === "ar" ? "rtl" : "ltr"}
          maxLength={MAX[field]}
          value={choice.text[field][lang]}
          placeholder={placeholder}
          onChange={(e) => onText(field, lang, e.target.value)}
          className={fieldClass}
        />
      )}
    </StudioField>
  );
}

function Words({ choice, ready, lang, onText }: WordsProps) {
  const t = useTranslations("studio.certificates.text");
  const area = useRef<HTMLTextAreaElement>(null);
  const body = choice.text.body[lang];
  const readyBody = ready.text.body?.[lang] ?? "";

  /** Into the words where the cursor is; an empty field starts from the ready sentence, which names it. */
  const addCourse = () => {
    const at = area.current?.selectionStart ?? body.length;
    const next = body === "" ? readyBody : body.slice(0, at) + COURSE_TOKEN + body.slice(area.current?.selectionEnd ?? at);
    if (next.length <= MAX.body) onText("body", lang, next);
    area.current?.focus();
  };

  return (
    <div className="grid grid-cols-1 gap-5">
      <p className="text-studio-muted text-[13px] leading-[1.8]">{t("hint")}</p>
      <Line field="title" label={t("heading")} placeholder={ready.text.title?.[lang]} choice={choice} lang={lang} onText={onText} />
      <Line field="presentation" label={t("presentation")} placeholder={ready.text.presentation?.[lang]} choice={choice} lang={lang} onText={onText} />
      <div className="grid grid-cols-1 gap-2">
        <StudioField label={t("body")} hint={t("bodyHint")}>
          {(props) => (
            <textarea
              {...props}
              ref={area}
              rows={3}
              dir={lang === "ar" ? "rtl" : "ltr"}
              maxLength={MAX.body}
              value={body}
              placeholder={readyBody}
              onChange={(e) => onText("body", lang, e.target.value)}
              className={textareaFieldClass}
            />
          )}
        </StudioField>
        <StudioButton kind="quiet" size="sm" icon={Plus} onClick={addCourse} className="justify-self-start">
          {t(body === "" ? "startFromReady" : "addCourse")}
        </StudioButton>
      </div>
    </div>
  );
}

type PartProps = WordsProps & {
  onChoice: (patch: Partial<CertificateChoice>) => void;
  onBusy: (busy: boolean) => void;
};

function Signatures({ choice, ready, lang, onText, onChoice, onBusy }: PartProps) {
  const t = useTranslations("studio.certificates.signatures");
  const { signer2_name: name2, signer2_title: title2 } = choice.text;
  const filled = Boolean(name2.ar || name2.en || title2.ar || title2.en || choice.signature2);
  const [opened, setOpened] = useState(false);
  const second = useId();
  const line = { choice, lang, onText };

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Line field="signer_name" label={t("name")} placeholder={ready.name} {...line} />
        <Line field="signer_title" label={t("role")} placeholder={ready.text.signer_title?.[lang]} {...line} />
      </div>
      <PictureField
        label={t("picture")}
        hint={t("pictureHint")}
        value={choice.signature}
        onChange={(signature) => onChoice({ signature })}
        onBusy={onBusy}
      />
      {filled || opened ? (
        <div role="group" aria-labelledby={second} className="border-studio-rule grid grid-cols-1 gap-5 border-t pt-4">
          <div className="flex items-center justify-between gap-3">
            <h3 id={second} className="text-studio-ink text-[15px] font-bold">
              {t("second")}
            </h3>
            <StudioButton
              kind="quiet"
              size="sm"
              icon={Trash2}
              onClick={() => {
                onChoice({
                  signature2: null,
                  text: { ...choice.text, signer2_name: { ar: "", en: "" }, signer2_title: { ar: "", en: "" } },
                });
                setOpened(false);
              }}
            >
              {t("removeSecond")}
            </StudioButton>
          </div>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <Line field="signer2_name" label={t("name2")} {...line} />
            <Line field="signer2_title" label={t("role2")} {...line} />
          </div>
          <PictureField
            label={t("picture2")}
            hint={t("secondHint")}
            value={choice.signature2}
            onChange={(signature2) => onChoice({ signature2 })}
            onBusy={onBusy}
          />
        </div>
      ) : (
        <StudioButton kind="soft" size="sm" icon={Plus} onClick={() => setOpened(true)} className="justify-self-start">
          {t("addSecond")}
        </StudioButton>
      )}
    </div>
  );
}

function Logo({ choice, ready, onChoice, onBusy }: Pick<PartProps, "choice" | "ready" | "onChoice" | "onBusy">) {
  const t = useTranslations("studio.certificates.logo");
  return (
    <div className="grid grid-cols-1 gap-3">
      <StudioSwitch checked={choice.show_logo} onChange={(show_logo) => onChoice({ show_logo })} label={t("show")} />
      {choice.show_logo && (
        <PictureField
          label={t("picture")}
          hint={t(choice.logo !== null ? "ownHint" : ready.logo_url !== null ? "siteHint" : "missingHint")}
          value={choice.logo}
          onChange={(logo) => onChoice({ logo })}
          onBusy={onBusy}
        />
      )}
    </div>
  );
}

function Terms({ choice, onChoice }: Pick<PartProps, "choice" | "onChoice">) {
  const t = useTranslations("studio.certificates.terms");
  const needed = choice.min_quiz_average;
  // What is being typed, which may not be a whole number yet.
  const [text, setText] = useState(String(needed ?? ""));
  useEffect(() => setText(String(needed ?? "")), [needed]);
  return (
    <div className="grid grid-cols-1 gap-3">
      <p className="text-studio-muted text-[13px] leading-[1.8]">{t("always")}</p>
      <StudioSwitch
        checked={needed !== null}
        onChange={(on) => onChoice({ min_quiz_average: on ? 80 : null })}
        label={t("average")}
        hint={t("averageHint")}
      />
      {needed !== null && (
        <StudioField label={t("percent")}>
          {(field) => (
            <input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                const typed = Number(e.target.value);
                if (Number.isInteger(typed) && typed >= 1 && typed <= 100) onChoice({ min_quiz_average: typed });
              }}
              onBlur={() => setText(String(needed))}
              className={`${fieldClass} max-w-32`}
            />
          )}
        </StudioField>
      )}
    </div>
  );
}
