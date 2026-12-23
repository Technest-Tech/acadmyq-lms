"use client";

import { BadgeCheck, BadgeX, FileQuestion } from "lucide-react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useLearnLook } from "@/components/learn/context";
import { LearnVerify } from "@/components/learn/new/verify";
import { Container } from "@/components/learn/sections";
import { useCertificateCheck } from "@/components/learn/use-certificate-check";

/** Whether a certificate is real. What it says is `useCertificateCheck`; each look draws it. */
export function VerifyScreen() {
  const { serial } = useParams<{ serial: string }>();
  return useLearnLook() === "new" ? <LearnVerify serial={serial} /> : <ClassicVerify serial={serial} />;
}

function ClassicVerify({ serial }: { serial: string }) {
  const t = useTranslations("learn");
  const { state, title, hint, facts, retry } = useCertificateCheck(serial);
  const Icon = state === "valid" ? BadgeCheck : state === "revoked" ? BadgeX : FileQuestion;

  return (
    <Container className="py-14 sm:py-20">
      <div
        className="bg-card mx-auto max-w-xl rounded-3xl border p-6 shadow-sm sm:p-9"
        role={state === "loading" ? "status" : undefined}
      >
        {state === "loading" ? (
          <>
            <span className="sr-only">{t("catalog.loading")}</span>
            <div className="bg-muted h-40 animate-pulse rounded-2xl" />
          </>
        ) : (
          <>
            <Icon
              className={state === "valid" ? "size-10 text-emerald-700" : "text-muted-foreground size-10"}
              aria-hidden
            />
            <h1 className="mt-4 text-2xl font-extrabold tracking-tight">{title}</h1>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{hint}</p>
            {state === "failed" && (
              <button
                type="button"
                onClick={retry}
                className="border-input bg-card hover:border-primary/40 hover:text-primary mt-5 inline-flex h-11 items-center rounded-xl border px-4 text-sm font-semibold shadow-sm transition-colors"
              >
                {t("new.retry")}
              </button>
            )}
            {facts.length > 0 && (
              <dl className="mt-6 grid gap-4 border-t pt-6">
                {facts.map(({ key, label, value }) => (
                  <div key={key}>
                    <dt className="text-muted-foreground text-xs font-semibold">{label}</dt>
                    <dd className="mt-0.5 font-bold break-words">{key === "serial" ? <bdi dir="ltr">{value}</bdi> : value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
      </div>
    </Container>
  );
}
