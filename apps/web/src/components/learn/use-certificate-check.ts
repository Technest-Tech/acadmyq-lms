"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useLearn } from "@/components/learn/context";
import { certificateDate } from "@/components/learn/use-certificate";
import { learnCheckCertificate, LearnApiError, type CertificateCheck } from "@/lib/learn-api";

type State =
  | { state: "loading" }
  | { state: "valid" | "revoked"; check: CertificateCheck }
  /** Nobody was given this number. */
  | { state: "unknown" }
  /** Not answered: too many checks from here in a minute, or no connection. */
  | { state: "failed"; busy: boolean };

export interface CertificateFact {
  key: "learner" | "course" | "issued" | "serial";
  label: string;
  value: string;
}

/** Checks a certificate by its number, and says the answer in words. */
export function useCertificateCheck(serial: string) {
  const t = useTranslations("learn.verify");
  const locale = useLocale();
  const { academy, siteName } = useLearn();
  const [now, setNow] = useState<State>({ state: "loading" });

  const load = useCallback(() => {
    setNow({ state: "loading" });
    learnCheckCertificate(academy, serial)
      .then((check) => setNow({ state: check.status === "VALID" ? "valid" : "revoked", check }))
      .catch((error: unknown) => {
        const status = error instanceof LearnApiError ? error.status : 0;
        setNow(status === 404 ? { state: "unknown" } : { state: "failed", busy: status === 429 });
      });
  }, [academy, serial]);

  useEffect(load, [load]);

  const facts: CertificateFact[] =
    "check" in now
      ? [
          { key: "learner", label: t("learner"), value: now.check.learner_name },
          { key: "course", label: t("course"), value: now.check.course_title },
          { key: "issued", label: t("issued"), value: certificateDate(now.check.issued_on, locale) },
          { key: "serial", label: t("serial"), value: now.check.serial },
        ]
      : [];

  const { state } = now;
  return {
    state,
    facts,
    retry: load,
    title: state === "loading" ? "" : t(`${state}.title`),
    hint:
      state === "loading"
        ? ""
        : state === "failed"
          ? t(now.busy ? "failed.busy" : "failed.hint")
          : t(`${state}.hint`, { name: siteName, serial }),
  };
}
