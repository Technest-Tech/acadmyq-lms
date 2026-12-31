"use client";

import { MessageCircleReply } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { getAutoFollowUps, setAutoFollowUps, type AutoFollow as AutoFollowPage } from "@/lib/whatsapp-desks-api";
import { useDeskError, useSince } from "./shared";

/**
 * المتابعة التلقائية: the customers the sales desk forgot (nobody answered, went silent, a
 * follow-up day that passed, a form that never wrote) and the approved message each would get, in
 * their own language. A trial run for now: the list is what would be sent, and nothing is.
 * Shows nothing where the academy does not have it.
 */
export function AutoFollow() {
  const t = useTranslations("whatsappDesks.auto");
  const since = useSince();
  const errorText = useDeskError();
  const [page, setPage] = useState<AutoFollowPage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    getAutoFollowUps()
      .then((res) => {
        if (alive && res) setPage(res);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (page === null) return null;

  const flip = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    try {
      setPage(await setAutoFollowUps(enabled));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="auto-follow">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <MessageCircleReply className="size-4" aria-hidden />
            {t("title")}
            <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">{t("dry")}</span>
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("hint")}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {t("rules", { cap: page.cap, most: page.most, gap: page.gap_days, from: page.hours.from, to: page.hours.to })}
          </p>
        </div>
        <Switch checked={page.enabled} disabled={busy} onChange={(e) => void flip(e.target.checked)} aria-label={t("title")} data-testid="auto-follow-switch" />
      </div>

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

      {page.enabled && (
        <p className="text-xs" data-testid="auto-follow-counts">
          {t("counts", { today: page.today, cap: page.cap, week: page.week.total })}
          {(["UNANSWERED", "SILENT", "DUE", "FORM"] as const)
            .filter((k) => (page.week.by_kind[k] ?? 0) > 0)
            .map((k) => ` · ${t(`kind.${k}`)} ${page.week.by_kind[k]}`)
            .join("")}
        </p>
      )}

      {page.rows.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t(page.enabled ? "empty" : "off")}</p>
      ) : (
        <ul className="max-h-[28rem] space-y-2 overflow-y-auto">
          {page.rows.map((r) => (
            <li key={r.id} className="rounded-xl border p-3 text-sm" data-testid={`auto-follow-${r.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{r.who || t("noName")}</span>
                <span className="bg-muted rounded-full px-2 py-0.5 text-xs font-medium">{t(`kind.${r.kind}`)}</span>
                {r.step > 1 && <span className="bg-muted rounded-full px-2 py-0.5 text-xs font-medium">{t("last")}</span>}
                <span className="bg-muted rounded-full px-2 py-0.5 text-xs font-medium">{t(`lang.${r.lang}`)}</span>
                <span className="text-muted-foreground ms-auto text-xs">
                  {r.line ? `${r.line} · ` : ""}
                  {since(r.at)}
                </span>
              </div>
              <p className="mt-1 text-xs whitespace-pre-line" dir="auto">
                {r.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
