"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api";
import { cn } from "@/lib/utils";

/** GET /api/academy/whatsapp/health — the academy's linked number dropped and has not come back. */
export function getWhatsAppHealth(): Promise<{ down: boolean; state: string | null }> {
  return apiFetch("/api/academy/whatsapp/health");
}

/**
 * On every page of the office: the academy's WhatsApp number is out, so reminders are not going
 * (أنا مسلم, support #8: "حتى لا نعتقد أن التذكيرات تعمل وهي متوقفة… خارج تبويب الواتساب نفسه").
 * Re-read every five minutes and on each page change; silent for teachers and for an academy
 * without the WhatsApp module.
 */
export function WhatsAppDownNotice({ pathname, className }: { pathname: string; className?: string }) {
  const t = useTranslations("whatsappDown");
  const { session, can } = useAuth();
  const [down, setDown] = useState(false);
  const applies =
    session !== null &&
    session.academyId !== null &&
    session.role !== "TEACHER" &&
    (session.capabilities?.includes("whatsapp.automation") ?? false);

  useEffect(() => {
    if (!applies) {
      setDown(false);
      return;
    }
    let alive = true;
    const read = () =>
      getWhatsAppHealth()
        .then((h) => alive && setDown(h.down))
        .catch(() => {});
    void read();
    const id = window.setInterval(read, 300_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [applies, pathname]);

  if (!applies || !down) return null;

  return (
    <div
      role="alert"
      data-testid="whatsapp-down-notice"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200",
        className,
      )}
    >
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 font-medium">{t("message")}</span>
      {can("settings.manage") && (
        <Link href="/whatsapp" className="font-semibold underline underline-offset-2">
          {t("action")}
        </Link>
      )}
    </div>
  );
}
