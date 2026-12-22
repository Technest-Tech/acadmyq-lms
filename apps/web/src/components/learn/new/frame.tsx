"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useLearn } from "@/components/learn/context";
import { LearnFooter, LearnHeader } from "@/components/learn/new/chrome";
import { newLookVars } from "@/components/learn/new/theme";
import { SiteWhatsappButton } from "@/components/learn/site-chrome";

/**
 * The new look's root and the furniture around every page. `.learn-new` is what switches on
 * app/learn-look.css, and it is added here and in SiteModal, nowhere else.
 *
 * `bare` is the lesson player: the same colours and type, with nothing around the lesson.
 */
export function LearnFrame({ bare, children }: { bare: boolean; children: ReactNode }) {
  const t = useTranslations("learn");
  const { site, lapsed } = useLearn();

  return (
    <div
      style={newLookVars(site.brand.color)}
      className="learn-site learn-new bg-learn-ground text-learn-ink min-h-screen"
    >
      {bare ? (
        <main className="min-h-screen">{children}</main>
      ) : (
        <div className="flex min-h-screen flex-col">
          <LearnHeader />
          {/* Said once, above every page: why there is no Buy button, and that a learner who
              already has courses can still sign in. */}
          {lapsed && (
            <p
              role="status"
              className="bg-learn-ink px-5 py-3 text-center text-[0.9375rem] leading-relaxed text-white"
            >
              {t("lapsed.banner")}
            </p>
          )}
          <main className="flex-1">{children}</main>
          <LearnFooter />
          <SiteWhatsappButton />
        </div>
      )}
    </div>
  );
}
