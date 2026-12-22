import { render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import { makeSession, withAuth } from "@/test/auth";
import { PlatformDataProvider, usePlatformData } from "./platform-data";
import type { Scope } from "./scope";

/** Everything the panel's owner may do; a test about a smaller role names its own. */
export const OWNER = [
  "academy.read",
  "academy.create",
  "academy.enter",
  "academy.configure",
  "academy.suspend",
  "academy.delete",
  "academy_billing.manage",
  "platform.manage",
];

/** A page of the panel with what its frame gives it: the shared reads, the scope and the notices. Test-only. */
export const panel = (children: ReactNode, permissions: string[] = OWNER) =>
  withAuth(
    makeSession("SUPER_ADMIN", { permissions }),
    <ToastProvider>
      <PlatformDataProvider>{children}</PlatformDataProvider>
    </ToastProvider>,
  );

export const openPanel = (children: ReactNode, permissions?: string[]) => render(panel(children, permissions));

/** The page as it is met with a scope already chosen at the top. */
export function InScope({ scope, children }: { scope: Scope; children: ReactNode }) {
  const { scope: standing, setScope } = usePlatformData();
  useEffect(() => setScope(scope), [scope, setScope]);
  return standing === scope ? children : null;
}
