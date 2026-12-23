"use client";

import { useTranslations } from "next-intl";
import { PfEmpty } from "./parts";
import { usePlatformData, type SourceKey } from "./platform-data";

/** In place of what a shared read brings: loading until it answers, and once it failed, that it did and another try. */
export function Waiting({ on, unread }: { on: SourceKey; unread: string }) {
  const t = useTranslations("platform");
  const { failed, refresh } = usePlatformData();
  if (!failed.includes(on)) return <PfEmpty title={t("loading")} />;
  return (
    <PfEmpty title={unread}>
      <button type="button" className="pf-btn" onClick={refresh}>
        {t("today.retry")}
      </button>
    </PfEmpty>
  );
}
