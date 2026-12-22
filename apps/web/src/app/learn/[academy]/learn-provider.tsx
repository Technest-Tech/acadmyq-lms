"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AuthForm,
  RedeemForm,
  type AuthMode,
} from "@/components/learn/auth-forms";
import {
  LearnContext,
  type LearnContextValue,
} from "@/components/learn/context";
import {
  SiteFooter,
  SiteHeader,
  SiteWhatsappButton,
} from "@/components/learn/site-chrome";
import { LearnFrame } from "@/components/learn/new/frame";
import { useSitePreview } from "@/components/learn/preview-bridge";
import { SiteTheme } from "@/components/learn/theme";
import { SiteModal } from "@/components/learn/site-modal";
import { LEARN_ERROR_KEYS } from "@/components/learn/learn-errors";
import { resolveSiteName } from "@/lib/learn-brand";
import {
  clearLearnToken,
  getLearnToken,
  learnLogout,
  learnMe,
  LearnApiError,
  onLearnSessionEnd,
  type LearnLook,
  type LearnProfile,
  type LearnSiteCommerce,
  type LearnSiteContent,
  type LearnSiteStats,
} from "@/lib/learn-api";

/**
 * State + chrome for one academy's public course site (docs/lms/09).
 *
 * The site CONTENT arrives as a prop — the layout fetched it on the server, so the branded header
 * paints immediately and there is no unbranded flash. Only the learner's own state (token, profile,
 * enrolments) is resolved in the browser, because it is per-visitor and cannot be cached per tenant.
 *
 * Sign-in and redeem exist both as modals here (so a CTA anywhere on the site never loses the
 * visitor's place) and as real pages; both render the same forms from components/learn/auth-forms.
 */

/** Nothing switched on — what an older API build (no `commerce` block) degrades to. */
const NO_COMMERCE: LearnSiteCommerce = {
  free: false,
  free_course: null,
  checkout: false,
  codes: false,
  paid: false,
};

export function LearnProvider({
  academy,
  site: published,
  stats,
  commerce,
  lapsed = false,
  look = "classic",
  academyName,
  siteUrl,
  children,
}: {
  academy: string;
  site: LearnSiteContent;
  stats: LearnSiteStats;
  commerce?: LearnSiteCommerce;
  /** The site answered `standing: LAPSED` — see LearnContextValue.lapsed. */
  lapsed?: boolean;
  /** Which drawing this site gets — see LearnContextValue.look. An older API sends none: classic. */
  look?: LearnLook;
  academyName: string;
  siteUrl?: string | null;
  children: ReactNode;
}) {
  const t = useTranslations("learn");
  const pathname = usePathname();

  // Inside the site builder's preview frame this is the unsaved draft, updated on every keystroke;
  // everywhere else it is null and the site renders what the server sent (preview-bridge.tsx).
  const draft = useSitePreview();
  const site = draft ?? published;

  const [learner, setLearner] = useState<LearnProfile | null>(null);
  const [enrolled, setEnrolled] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [afterAuth, setAfterAuth] = useState<(() => void) | null>(null);
  const [authIntent, setAuthIntent] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!getLearnToken(academy)) {
      setLearner(null);
      setEnrolled(new Set());
      setLoading(false);
      return;
    }
    try {
      const me = await learnMe(academy);
      setLearner(me.learner);
      setEnrolled(new Set(me.enrolled_course_ids));
    } catch (e) {
      // Only an answer ends the session. A dropped connection says nothing about it, and throwing
      // the token away then would cost the learner one of their devices.
      if (e instanceof LearnApiError && (e.status === 401 || e.status === 403)) clearLearnToken(academy);
      setLearner(null);
      setEnrolled(new Set());
    } finally {
      setLoading(false);
    }
  }, [academy]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The server ended this session: the account is on more devices than the trainer allows, or the
  // trainer signed it out. Say which, with the way back in under it, wherever the learner was.
  const leaving = useRef(false);
  useEffect(
    () =>
      onLearnSessionEnd((end) => {
        if (end.academy !== academy || leaving.current) return;
        setLearner(null);
        setEnrolled(new Set());
        if (end.code === "signed_out_device_limit" || end.code === "signed_out_by_trainer") {
          setAfterAuth(null);
          setAuthIntent(t(LEARN_ERROR_KEYS[end.code]));
          setAuthMode("login");
        }
      }),
    [academy, t],
  );

  const logout = useCallback(async () => {
    leaving.current = true;
    try {
      await learnLogout(academy);
    } catch {
      /* best effort — the local token is cleared either way */
    }
    leaving.current = false;
    clearLearnToken(academy);
    setLearner(null);
    setEnrolled(new Set());
  }, [academy]);

  const requireAuth = useCallback(
    (then?: () => void, intent?: string) => {
      if (learner) {
        then?.();
        return;
      }
      setAfterAuth(() => then ?? null);
      setAuthIntent(intent ?? null);
      setAuthMode("login");
    },
    [learner],
  );

  // The brand name the client typed wins, else the name their client record carries; only a site
  // with neither says "the learning platform" in the visitor's language (lib/learn-brand.ts).
  const siteName =
    resolveSiteName(site.brand.name, academyName) ?? t("brand.fallbackName");
  const resolvedCommerce = commerce ?? NO_COMMERCE;

  const value = useMemo<LearnContextValue>(
    () => ({
      academy,
      site,
      stats,
      commerce: resolvedCommerce,
      lapsed,
      look,
      siteName,
      siteUrl: siteUrl ?? null,
      learner,
      enrolled,
      loading,
      isEnrolled: (id) => enrolled.has(id),
      refresh,
      logout,
      requireAuth,
      openAuth: (mode: AuthMode = "login") => setAuthMode(mode),
      openRedeem: () => requireAuth(() => setRedeemOpen(true)),
    }),
    [
      academy,
      site,
      stats,
      resolvedCommerce,
      lapsed,
      look,
      siteName,
      siteUrl,
      learner,
      enrolled,
      loading,
      refresh,
      logout,
      requireAuth,
    ],
  );

  // The player is a focus surface: marketing chrome around a lesson video is noise, and the lesson
  // sidebar already carries its own navigation back to the course.
  const bare = pathname?.includes("/watch/") ?? false;

  return (
    <LearnContext.Provider value={value}>
      {look === "new" ? (
        <LearnFrame bare={bare}>{children}</LearnFrame>
      ) : (
        <SiteTheme color={site.brand.color}>
          {bare ? (
            <main className="min-h-screen">{children}</main>
          ) : (
            <div className="flex min-h-screen flex-col">
              <SiteHeader />
              {/* Said once, above every page: the visitor who came to buy learns why there is no
                  Buy button, and a learner who already has courses learns they can still sign in. */}
              {lapsed && (
                <p
                  role="status"
                  className="bg-muted text-muted-foreground border-b px-4 py-2.5 text-center text-sm"
                >
                  {t("lapsed.banner")}
                </p>
              )}
              <main className="flex-1">{children}</main>
              <SiteFooter />
              {/* Everywhere but the player: a floating CTA over a lesson video is exactly the kind of
                  chrome the bare branch exists to remove. */}
              <SiteWhatsappButton />
            </div>
          )}
        </SiteTheme>
      )}

      {authMode !== null && (
        <SiteModal
          open
          onClose={() => {
            setAuthMode(null);
            setAuthIntent(null);
          }}
          title={authMode === "login" ? t("auth.signIn") : t("auth.register")}
        >
          <AuthForm
            academy={academy}
            mode={authMode}
            intent={authIntent ?? undefined}
            onModeChange={setAuthMode}
            onDone={async () => {
              setAuthMode(null);
              setAuthIntent(null);
              await refresh();
              const cb = afterAuth;
              setAfterAuth(null);
              // The visitor came here to do something. Signing in finishes that, rather than
              // dropping them on whatever page happened to be behind the dialog.
              cb?.();
            }}
          />
        </SiteModal>
      )}

      {redeemOpen && (
        <SiteModal
          open
          onClose={() => setRedeemOpen(false)}
          title={t("redeem.title")}
        >
          <RedeemForm
            academy={academy}
            onDone={async () => {
              setRedeemOpen(false);
              await refresh();
            }}
          />
        </SiteModal>
      )}
    </LearnContext.Provider>
  );
}
