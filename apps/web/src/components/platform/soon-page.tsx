"use client";

import { useTranslations } from "next-intl";
import { PageHead } from "./page-head";
import { SECTIONS } from "./nav";

/** A section the design has and the product does not yet: said plainly, with nothing made up in it. */
export function SoonPage({ section }: { section: "team" | "assistant" }) {
  const t = useTranslations("platform");
  const Icon = SECTIONS.find((s) => s.key === section)!.icon;

  return (
    <>
      <PageHead title={t(`section.${section}`)} sub={t("scope.all")} />
      <div className="pf-ui pf-panel" data-testid="soon-page">
        <div className="pf-empty pf-soon-page">
          <Icon aria-hidden />
          <h3>{t("soon")}</h3>
          <p>{t(`soonPage.${section}`)}</p>
        </div>
      </div>
    </>
  );
}
