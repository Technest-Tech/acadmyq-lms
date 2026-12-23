"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { clientTabHref, clientViewHref, displayHost, subdomainUrl } from "@/components/clients/client-summary";
import { getLmsLinks, type LmsLinks } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PfMeter, PfPanel, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { useEnd, useFirstColumns, type ProductTable } from "./products-screen";
import { courseEnd, gigabytes, type CourseView, type ProductRow } from "./rules";

/** «المنصات»: each platform against its limits, and when its period ends. */
export function PlatformsTable(table: ProductTable) {
  const t = useTranslations("platform.products");
  const end = useEnd();
  const columns: PfColumn<ProductRow>[] = [
    ...useFirstColumns(),
    {
      key: "storage",
      label: t("column.storage"),
      cell: ({ usage }) => (usage === undefined ? "—" : <PfMeter used={gigabytes(usage.storage_bytes)} limit={usage.storage_limit_bytes == null ? null : gigabytes(usage.storage_limit_bytes)} />),
    },
    { key: "learners", label: t("column.students"), cell: ({ usage }) => (usage === undefined ? "—" : <PfMeter used={usage.active_learners} limit={usage.max_learners} />) },
    { key: "courses", label: t("column.courses"), cell: ({ usage }) => (usage === undefined ? "—" : <PfMeter used={usage.courses_published} limit={usage.max_courses} />) },
    { key: "end", label: t("column.end"), cell: (row) => end(courseEnd(row)) },
  ];
  return <PfTable columns={columns} {...table} rowKey={(row) => row.client.id} href={(row) => clientTabHref(row.client.id, "services")} data-testid="platforms-table" />;
}

const PAYMENTS_TONE: Record<LmsLinks["payments"], Tone> = { NONE: "gray", OFF: "orange", TEST: "orange", LIVE: "green" };

/** One question asked of every platform: its videos, its content, its learners, its address, its payments. */
export function CourseLens({ view, ...table }: ProductTable & { view: Exclude<CourseView, "platforms" | "space" | "margin"> }) {
  const t = useTranslations("platform.products");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { now } = usePlatformData();
  const [links, setLinks] = useState<ReadonlyMap<string, LmsLinks> | null>(null);
  const [failed, setFailed] = useState(false);
  const joined = view === "domains" || view === "payments";

  useEffect(() => {
    if (!joined) return;
    let alive = true;
    getLmsLinks()
      .then((answer) => {
        if (!alive) return;
        setLinks(new Map(answer.links.map((row) => [row.academy_id, row])));
        setFailed(false);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [joined, now]);

  const n = (value: number) => formatNumber(value, locale);
  const wait = failed ? t("unread") : tPanel("loading");
  const href = (row: ProductRow) =>
    view === "domains"
      ? clientViewHref(row.client.id, "domains")
      : view === "payments"
        ? clientViewHref(row.client.id, "gateway")
        : row.client.client_type === "LMS"
          ? clientTabHref(row.client.id, "courses")
          : clientTabHref(row.client.id, "services");

  const fact = (row: ProductRow) => {
    const { usage, client } = row;
    const link = links?.get(client.id);
    switch (view) {
      case "videos":
        if (usage === undefined) return "—";
        if (usage.media_failed > 0) return <PfTag tone="red">{t("videos.failed", { count: usage.media_failed, n: n(usage.media_failed) })}</PfTag>;
        if (usage.media_processing > 0) return <PfTag tone="orange">{t("videos.working", { count: usage.media_processing, n: n(usage.media_processing) })}</PfTag>;
        return usage.storage_bytes > 0 ? <PfTag tone="green">{t("videos.ready")}</PfTag> : <PfTag tone="gray">{t("videos.none")}</PfTag>;
      case "content":
        return usage === undefined
          ? "—"
          : [t("content.published", { n: n(usage.courses_published) }), t("content.draft", { n: n(usage.courses_draft) }), t("content.lessons", { n: n(usage.lessons) })].join(" · ");
      case "learners":
        return usage === undefined
          ? "—"
          : [t("learners.active", { n: n(usage.active_learners) }), t("learners.blocked", { n: n(Math.max(0, usage.learners - usage.active_learners)) })].join(" · ");
      case "domains": {
        const handle = subdomainUrl(client.subdomain);
        return (
          <>
            <bdi dir="ltr">{link?.host ?? (handle === null ? "—" : displayHost(handle))}</bdi>
            <small>{links === null ? wait : link?.host == null ? t("domain.ours") : t(link.host_status === "LIVE" ? "domain.live" : link.host_status === "FAILED" ? "domain.failed" : "domain.waiting")}</small>
          </>
        );
      }
      case "payments":
        return links === null ? wait : <PfTag tone={PAYMENTS_TONE[link?.payments ?? "NONE"]}>{t(`payments.${link?.payments ?? "NONE"}`)}</PfTag>;
    }
  };

  const columns: PfColumn<ProductRow>[] = [
    { key: "platform", label: t("column.platform"), cell: (row) => <Link href={href(row)}>{row.client.name}</Link> },
    { key: "fact", label: t(view === "videos" ? "column.conversion" : "column.fact"), cell: fact },
    { key: "manage", label: t("column.manage"), cell: () => t(joined ? "manage.links" : "manage.review") },
  ];
  // What went wrong is what one opens this list for.
  const rows = view === "videos" ? [...table.rows].sort((a, b) => (b.usage?.media_failed ?? 0) - (a.usage?.media_failed ?? 0)) : table.rows;

  return (
    <PfPanel
      title={t(`lens.${view}`)}
      action={
        view === "videos" &&
        rows.some((row) => (row.usage?.media_failed ?? 0) > 0) && (
          <Link href="/admin/operations" className="pf-btn">
            {t("videos.jobs")}
          </Link>
        )
      }
      data-testid={`lens-${view}`}
    >
      <PfTable columns={columns} {...table} rows={rows} rowKey={(row) => row.client.id} href={href} />
    </PfPanel>
  );
}
