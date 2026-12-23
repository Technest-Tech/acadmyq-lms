"use client";

import { ArrowRight, Check, Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { readStartScreen, saveStartScreen, type StartScreen } from "./start-screen";

/** The top of a rebuilt page: its name, one line under it, and what the page is mostly for. */
export function PageHead({
  title,
  sub,
  start,
  newClient = false,
  back,
  action,
}: {
  title: string;
  sub: ReactNode;
  start?: StartScreen;
  newClient?: boolean;
  /** The list this page was opened from: «رجوع». */
  back?: string;
  /** What the page is mostly for, when that is not a new client. */
  action?: ReactNode;
}) {
  const t = useTranslations("platform");
  const { can } = useAuth();
  const [opensOn, setOpensOn] = useState<StartScreen | null>(null);
  useEffect(() => setOpensOn(readStartScreen()), []);

  return (
    <div className="pf-ui pf-page-head">
      <div>
        <h1>{title}</h1>
        <small>{sub}</small>
      </div>
      <div className="pf-page-tools">
        {start !== undefined && opensOn !== null && (
          <button
            type="button"
            className="pf-link pf-pref"
            aria-pressed={opensOn === start}
            data-testid="start-screen"
            onClick={() => {
              saveStartScreen(start);
              setOpensOn(start);
            }}
          >
            {opensOn === start ? (
              <>
                <Check size={15} aria-hidden />
                {t("start.on")}
              </>
            ) : (
              t("start.set")
            )}
          </button>
        )}
        {back !== undefined && (
          <Link href={back} className="pf-btn" data-testid="back-to-list">
            <ArrowRight size={17} className="pf-flip" aria-hidden />
            {t("back")}
          </Link>
        )}
        {action}
        {newClient && can("academy.create") && (
          <Link href="/admin/clients/new" className="pf-btn pf-primary" data-testid="new-client">
            <Plus size={17} aria-hidden />
            {t("newClient")}
          </Link>
        )}
      </div>
    </div>
  );
}
