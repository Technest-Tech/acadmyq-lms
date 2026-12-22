"use client";

import {
  CalendarCheck2,
  CalendarClock,
  ExternalLink,
  Eye,
  EyeOff,
  Inbox,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { bookingPresets, type BookingPresetKey } from "@/components/courses/use-bookings";
import type { BookingForm, BookingFormInput } from "@/lib/api";
import { StudioButton } from "../button";
import { StudioCopyLink } from "../copy-link";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioListFailed, StudioListLoading } from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPanel } from "../panel";
import type { BookingDesk } from "./bookings-screen";

/** The forms on the trainer's site, and three starting points for another one. */
export function BookingForms({ desk }: { desk: BookingDesk }) {
  const t = useTranslations("studio.bookings");
  const { forms, canManage } = desk;

  if (desk.formsFailed && (forms === null || forms.length === 0)) {
    return (
      <StudioPanel flush>
        <StudioListFailed data-testid="studio-forms-failed" onRetry={desk.refresh}>
          {t("formsFailed")}
        </StudioListFailed>
      </StudioPanel>
    );
  }
  if (forms === null) {
    return (
      <StudioPanel flush>
        <StudioListLoading data-testid="studio-forms-loading" />
      </StudioPanel>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-[14px] lg:gap-5">
      {desk.siteUrl === null && forms.length > 0 && (
        <StudioNote tone="wait">{t("noSiteYet")}</StudioNote>
      )}

      {forms.length > 0 && (
        <ul
          className="grid grid-cols-1 gap-[14px] lg:grid-cols-2 lg:gap-5"
          data-testid="studio-forms"
        >
          {forms.map((form) => (
            <li key={form.id} className="min-w-0">
              <FormCard form={form} desk={desk} />
            </li>
          ))}
        </ul>
      )}

      {canManage ? (
        <StartingPoints
          forms={forms}
          onPick={(input) => {
            desk.dismissAlert();
            desk.startForm(input);
          }}
        />
      ) : (
        forms.length === 0 && (
          <StudioPanel flush>
            <StudioEmpty icon={CalendarCheck2} title={t("noForms")} />
          </StudioPanel>
        )
      )}
    </div>
  );
}

function StartingPoints({
  forms,
  onPick,
}: {
  forms: BookingForm[];
  onPick: (input: BookingFormInput | null) => void;
}) {
  const t = useTranslations("studio.bookings");
  const words = (key: BookingPresetKey) => ({
    title: t(`presets.${key}.title`),
    description: t(`presets.${key}.description`),
  });
  const presets = bookingPresets(
    { consultation: words("consultation"), course: words("course") },
    forms,
  );
  const choices = [
    ...presets.map((p) => ({
      ...p,
      Icon: p.key === "consultation" ? CalendarClock : CalendarCheck2,
    })),
    { key: "blank" as const, input: null, Icon: Plus },
  ];

  return (
    <StudioPanel
      title={forms.length === 0 ? t("first") : t("another")}
      data-testid="studio-form-presets"
    >
      {forms.length === 0 && (
        <p className="text-studio-muted mb-4 text-sm leading-[1.8]">{t("firstHint")}</p>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {choices.map(({ key, input, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => onPick(input)}
            className="studio-focus studio-press border-studio-rule-strong hover:border-studio-blue hover:bg-studio-tint rounded-studio-control flex min-h-14 items-start gap-3 border p-4 text-start"
          >
            <Icon
              className="text-studio-blue mt-0.5 size-5 shrink-0"
              aria-hidden
              strokeWidth={1.85}
            />
            <span className="min-w-0">
              <span className="text-studio-ink block text-sm font-bold">
                {t(`presets.${key}.title`)}
              </span>
              <span className="text-studio-muted block text-[13px] leading-[1.7]">
                {t(`presets.${key}.hint`)}
              </span>
            </span>
          </button>
        ))}
      </div>
    </StudioPanel>
  );
}

function FormCard({ form, desk }: { form: BookingForm; desk: BookingDesk }) {
  const t = useTranslations("studio.bookings");
  const tOld = useTranslations("bookings.forms");
  const tCourses = useTranslations("studio.courses");
  const tTools = useTranslations("studio.tools");
  const { canManage } = desk;
  const live = form.status === "ACTIVE";
  const url = live ? form.url : null;
  const asks = [
    tOld("asks.contact"),
    form.ask_email && tOld("asks.email"),
    form.ask_course && t("askedCourse"),
    form.ask_date && tOld("asks.date"),
    form.choices.length > 0 && (form.choice_label || tOld("asks.choice")),
    form.ask_message && tOld("asks.message"),
  ].filter((v): v is string => Boolean(v));

  return (
    <article className="bg-studio-surface border-studio-rule rounded-studio flex h-full min-w-0 flex-col gap-3 border p-4 md:p-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-studio text-studio-ink text-[17px] leading-[1.6] font-[650] [overflow-wrap:anywhere]">
            <bdi>{form.title}</bdi>
          </h2>
          <p dir="ltr" className="text-studio-muted w-fit text-[13px] [overflow-wrap:anywhere]">
            /book/{form.slug}
          </p>
        </div>
        <StudioChip tone={live ? "ok" : "neutral"}>{tOld(live ? "live" : "hidden")}</StudioChip>
      </div>

      <dl className="grid grid-cols-1 gap-2 text-[13px] leading-[1.7]">
        <div>
          <dt className="text-studio-muted inline">{t("asks")} </dt>
          <dd className="text-studio-ink inline [overflow-wrap:anywhere]">
            {asks.map((ask, i) => (
              <span key={i}>
                {i > 0 && t("comma")}
                <bdi>{ask}</bdi>
              </span>
            ))}
          </dd>
        </div>
        {live && (
          <div>
            <dt className="text-studio-muted inline">{t("placed")} </dt>
            <dd className="text-studio-ink inline">
              {t(
                form.show_in_nav
                  ? form.show_on_home
                    ? "placedBoth"
                    : "placedNav"
                  : form.show_on_home
                    ? "placedHome"
                    : "placedLink",
              )}
            </dd>
          </div>
        )}
      </dl>

      <div className="border-studio-rule mt-auto flex flex-wrap items-center gap-2 border-t pt-3">
        <StudioButton
          kind="quiet"
          size="sm"
          icon={Inbox}
          onClick={() => desk.showRequestsOf(form)}
          className="me-auto"
        >
          {tOld("requests", { count: form.requests_total })}
          {form.requests_new > 0 && ` · ${t("newOnes", { count: form.requests_new })}`}
        </StudioButton>
        {url !== null && <StudioCopyLink url={url} title={form.title} />}
        {canManage && (
          <StudioButton
            kind="soft"
            size="sm"
            icon={Pencil}
            aria-label={tCourses("editNamed", { title: form.title })}
            onClick={() => {
              desk.dismissAlert();
              desk.editForm(form);
            }}
          >
            {tCourses("edit")}
          </StudioButton>
        )}
        <StudioMenu
          label={tCourses("menu", { title: form.title })}
          groups={[
            url !== null
              ? [
                  {
                    icon: ExternalLink,
                    label: tTools("openOnSite"),
                    onClick: () => void window.open(url, "_blank", "noreferrer"),
                  },
                ]
              : [],
            canManage
              ? [
                  {
                    icon: live ? EyeOff : Eye,
                    label: tOld(live ? "hide" : "show"),
                    onClick: () => void desk.toggleForm(form),
                  },
                ]
              : [],
            canManage
              ? [
                  {
                    icon: Trash2,
                    label: t("deleteForm"),
                    destructive: true,
                    onClick: () => {
                      desk.dismissAlert();
                      desk.askDeleteForm(form);
                    },
                  },
                ]
              : [],
          ]}
        />
      </div>
    </article>
  );
}
