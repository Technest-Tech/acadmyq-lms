"use client";

import { ChevronDown, Mail, Ticket } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnPageHeader,
  LearnSection,
  learnFieldClass,
} from "@/components/learn/new/ui";
import { useSocialLinks } from "@/components/learn/site-chrome";
import { WhatsappIcon } from "@/components/learn/social-icons";
import { useAskAboutCourse, useContactChannels } from "@/components/learn/use-contact";
import { cn } from "@/lib/utils";

/**
 * The contact page in the new look: the ways in the trainer filled in, then a message about a course
 * that is already written. There is no form, because nothing here would deliver one.
 */
export function LearnContact() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { site, siteName, commerce, openRedeem } = useLearn();
  const channels = useContactChannels();
  const socials = useSocialLinks();
  const { contact } = site;

  return (
    <>
      <LearnPageHeader
        title={t("contact.title")}
        // A code is mentioned only where the trainer hands them out.
        hint={t(commerce.codes ? "contact.subtitle" : "new.contact.hint", { name: siteName })}
      />

      <LearnContainer className="py-10 sm:py-14">
        {channels.length > 0 ? (
          <ul className="border-learn-rule max-w-3xl border-t">
            {channels.map(({ Icon, label, value, href: to }) => {
              const body = (
                <>
                  <Icon className="text-learn-accent size-6 shrink-0" />
                  <span className="grid min-w-0 flex-1 grid-cols-1 gap-x-6 sm:grid-cols-[11rem_minmax(0,1fr)]">
                    <span className="text-learn-muted">{label}</span>
                    {/* A number or an address reads its own way, and starts where the others do. */}
                    <bdi className="justify-self-start font-bold break-words [overflow-wrap:anywhere]">
                      {value}
                    </bdi>
                  </span>
                </>
              );
              const row = "flex min-h-18 items-center gap-4 px-2 py-4";
              return (
                <li key={label} className="border-learn-rule border-b">
                  {to ? (
                    <a
                      href={to}
                      {...(to.startsWith("http") && {
                        target: "_blank",
                        rel: "noopener noreferrer",
                      })}
                      className={cn(
                        row,
                        "learn-focus hover:bg-learn-sunken hover:text-learn-accent transition-colors",
                      )}
                    >
                      {body}
                    </a>
                  ) : (
                    <div className={row}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          // Nothing filled in: something useful about the site, never about its settings.
          <LearnEmpty title={t("contact.fallbackTitle")} hint={t("contact.fallbackBody")}>
            <LearnButton size="md" href={href("/courses")}>
              {t("catalog.browse")}
            </LearnButton>
          </LearnEmpty>
        )}

        {socials.length > 0 && (
          <div className="mt-9 flex flex-wrap items-center gap-2.5">
            <span className="me-2 font-bold">{t("contact.follow")}</span>
            {socials.map(({ key, href: to, label, Icon }) => (
              <a
                key={key}
                href={to}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={label}
                className="learn-focus learn-press rounded-learn-control border-learn-rule-strong hover:border-learn-accent hover:text-learn-accent flex size-11 items-center justify-center border"
              >
                <Icon className="size-[1.125rem]" />
              </a>
            ))}
          </div>
        )}

        {contact.map_url && (
          <iframe
            src={contact.map_url}
            title={t("contact.map")}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="rounded-learn border-learn-rule mt-10 h-80 w-full border"
          />
        )}

        {commerce.codes && (
          <div className="border-learn-rule rounded-learn mt-10 flex max-w-3xl flex-wrap items-center justify-between gap-x-8 gap-y-4 border p-5 sm:p-6">
            <div className="min-w-0 max-w-md">
              <h2 className="text-lg font-bold">{t("contact.haveCode")}</h2>
              <p className="text-learn-muted mt-0.5 leading-relaxed">{t("redeem.hint")}</p>
            </div>
            <LearnButton
              kind="outline"
              size="md"
              icon={Ticket}
              onClick={openRedeem}
              className="max-sm:w-full"
            >
              {t("redeem.cta")}
            </LearnButton>
          </div>
        )}
      </LearnContainer>

      {(contact.whatsapp || contact.email) && <AskAboutCourse />}
    </>
  );
}

/** Pick a course, and the message to the trainer is written with its name in it. */
function AskAboutCourse() {
  const t = useTranslations("learn");
  const id = useId();
  const ask = useAskAboutCourse();
  if (ask === null) return null;

  return (
    <LearnSection ground="tint">
      <div className="max-w-2xl">
        <h2 className="text-[1.625rem] leading-[1.4] font-bold sm:text-[2rem]">
          {t("contact.askTitle")}
        </h2>
        <p className="text-learn-muted mt-1.5 leading-relaxed">{t("contact.askHint")}</p>
        <label htmlFor={id} className="mt-6 mb-2 block text-[0.9375rem] font-bold">
          {t("contact.courseLabel")}
        </label>
        <span className="relative block">
          <select
            id={id}
            value={ask.slug}
            onChange={(e) => ask.setSlug(e.target.value)}
            disabled={ask.courses === null}
            className={cn(learnFieldClass, "appearance-none truncate pe-11")}
          >
            <option value="">
              {t(ask.courses === null ? "contact.loadingCourses" : "contact.courseAny")}
            </option>
            {(ask.courses ?? []).map((course) => (
              <option key={course.id} value={course.slug}>
                {course.title}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute end-4 top-1/2 size-4 -translate-y-1/2"
            aria-hidden
          />
        </span>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          {ask.whatsappHref && (
            <LearnButton href={ask.whatsappHref}>
              <WhatsappIcon />
              {t("contact.askOnWhatsapp")}
            </LearnButton>
          )}
          {ask.mailHref && (
            <LearnButton
              kind={ask.whatsappHref ? "outline" : "solid"}
              icon={Mail}
              href={ask.mailHref}
            >
              {t("contact.askByEmail")}
            </LearnButton>
          )}
        </div>
      </div>
    </LearnSection>
  );
}
