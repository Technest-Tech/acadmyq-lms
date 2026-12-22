"use client";

import { Check, Clapperboard, Copy, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCopyLink } from "@/components/courses/course-link";
import { StudioButton } from "./button";
import { useStudioData } from "./studio-data";

/**
 * What a new trainer does next so that a first order or a first learner can arrive: publish a
 * course, then add a way to be paid, then share the site. It is read from the account's own record
 * (the dashboard the frame already holds), and offers only what this person may do.
 *
 * Null while the record is not known, or when nothing here is theirs to do: the empty list then
 * says only what it can stand behind.
 */
export function useNextStep(): { hint: string; action: ReactNode } | null {
  const t = useTranslations("studio.next");
  const tSite = useTranslations("studio.overview.site");
  const { can } = useAuth();
  const { dashboard } = useStudioData();
  const url = dashboard?.site.url ?? null;
  const { copied, copy } = useCopyLink(url);

  if (dashboard === null) return null;

  if (dashboard.site.published_courses === 0) {
    return can("course.manage")
      ? {
          hint: t("publish"),
          action: (
            <StudioButton kind="primary" icon={Clapperboard} href="/lms/courses">
              {t("publishAction")}
            </StudioButton>
          ),
        }
      : null;
  }

  const setup = dashboard.setup;
  if (setup && !setup.done.payment && !setup.payment_not_needed && can("payment_method.manage")) {
    return {
      hint: t("payment"),
      action: (
        <StudioButton kind="primary" icon={Wallet} href="/lms/payments">
          {t("paymentAction")}
        </StudioButton>
      ),
    };
  }

  if (url === null) return null;
  return {
    hint: t("share"),
    action: (
      <StudioButton kind="primary" icon={copied ? Check : Copy} onClick={copy}>
        <span aria-live="polite">{copied ? tSite("copied") : tSite("copy")}</span>
      </StudioButton>
    ),
  };
}
