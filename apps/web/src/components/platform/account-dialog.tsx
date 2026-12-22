"use client";

import { KeyRound, LifeBuoy, LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { useTheme, type Theme } from "@/components/theme-provider";
import { LOCALE_COOKIE, locales, type Locale } from "@/i18n/config";
import { PfDialog, PfSelect } from "./parts";

const THEMES: readonly Theme[] = ["light", "dark", "system"];

/** Everything about the person rather than the work: language, look, password, help and the way out. */
export function AccountDialog({ onClose, onPassword }: { onClose: () => void; onPassword: () => void }) {
  const t = useTranslations("platform.account");
  const tAuth = useTranslations("auth");
  const tHeader = useTranslations("header");
  const tLocale = useTranslations("locale");
  const tTheme = useTranslations("theme");
  const locale = useLocale();
  const router = useRouter();
  const { session, signOut, changeLocale } = useAuth();
  const { theme, setTheme } = useTheme();
  if (session === null) return null;

  const switchLocale = (next: Locale) => {
    document.cookie = `${LOCALE_COOKIE}=${next};path=/;max-age=31536000;samesite=lax`;
    void changeLocale(next).catch(() => {});
    router.refresh();
  };

  return (
    <PfDialog title={t("title")} onClose={onClose} data-testid="account-dialog">
      <div className="pf-fields" style={{ gap: 0 }}>
        <div className="pf-detail" data-testid="current-user">
          <span>{session.user.fullName}</span>
          <b dir="ltr">{session.user.email}</b>
        </div>
        <div className="pf-detail">
          <span>{tHeader("language")}</span>
          <b>
            <PfSelect
              aria-label={tHeader("language")}
              value={locale}
              onChange={(e) => switchLocale(e.target.value as Locale)}
              data-testid="account-locale"
            >
              {locales.map((l) => (
                <option key={l} value={l}>
                  {tLocale(l)}
                </option>
              ))}
            </PfSelect>
          </b>
        </div>
        <div className="pf-detail">
          <span>{tTheme("label")}</span>
          <b>
            <PfSelect aria-label={tTheme("label")} value={theme} onChange={(e) => setTheme(e.target.value as Theme)} data-testid="account-theme">
              {THEMES.map((value) => (
                <option key={value} value={value}>
                  {tTheme(value)}
                </option>
              ))}
            </PfSelect>
          </b>
        </div>
      </div>
      <div className="pf-foot">
        <Link href="/help" className="pf-btn" onClick={onClose}>
          <LifeBuoy size={17} aria-hidden />
          {tHeader("help")}
        </Link>
        <button type="button" className="pf-btn" onClick={onPassword} data-testid="change-password">
          <KeyRound size={17} aria-hidden />
          {tAuth("changePassword")}
        </button>
        <button type="button" className="pf-btn pf-danger" onClick={() => void signOut()} data-testid="sign-out">
          <LogOut size={17} className="pf-flip" aria-hidden />
          {tAuth("signOut")}
        </button>
      </div>
    </PfDialog>
  );
}
