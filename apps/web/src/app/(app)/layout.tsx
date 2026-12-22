import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { AuthProvider } from "@/components/auth-provider";
import { HelpProvider } from "@/components/help/help-provider";
import { StudioGate } from "@/components/studio/studio-gate";
import { WORKSPACE_INIT_SCRIPT } from "@/lib/branding";

/**
 * Nothing behind the login belongs in a search index. A crawler that follows a stray link in here
 * gets a sign-in screen, which is a poor result for whoever clicked it and a duplicate of the real
 * `/login` page for the index. `/robots.txt` says the same thing by path; this says it on the page
 * itself, which is what actually removes an already-indexed url.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The authenticated area. Everything under `(app)` — a route group, so it adds nothing to the
 * URL — renders inside the same shell.
 *
 * This has to be a *layout*, not a per-page wrapper: the App Router keeps a layout mounted across
 * navigations within its segment and swaps only `children`. Previously every page mounted its own
 * <AuthProvider><AppShell>, which put them in the page subtree — so each navigation unmounted and
 * remounted them, blanking the sidebar to a full-screen spinner and re-running /auth/me before any
 * chrome could paint. Here the session is fetched once and the chrome never unmounts.
 *
 * Public surfaces (the landing page, /login, /r/{token} calls, the token-link pages) live outside
 * this group and get no shell — and, importantly, never trigger the session fetch.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: WORKSPACE_INIT_SCRIPT }} />
      <AuthProvider>
        {/* Around the shell, so the header's "?", a page's own help links and the dashboard's
            first-steps card all open the one help drawer. */}
        <HelpProvider>
          {/* A course-platform account works in the studio; everyone else in the shell they know.
              The gate decides (components/studio/studio-gate.tsx) and mounts exactly one of them. */}
          <StudioGate school={<AppShell>{children}</AppShell>}>{children}</StudioGate>
        </HelpProvider>
      </AuthProvider>
    </>
  );
}
