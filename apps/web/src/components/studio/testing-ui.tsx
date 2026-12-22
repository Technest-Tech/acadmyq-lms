import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { AuthContext } from "@/components/auth-provider";
import { authValue, makeSession } from "@/test/auth";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { StudioDataContext, type StudioData } from "./studio-data";
import { dashboardFixture, STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "./testing";

/** Renders one studio screen the way the shell mounts it: signed in, with the shared studio data. Test-only. */
export function renderInStudio(
  ui: ReactNode,
  {
    permissions = TRAINER_PERMISSIONS,
    capabilities = STUDIO_CAPABILITIES,
    locale = "en",
    data = {},
  }: {
    permissions?: string[];
    capabilities?: string[];
    locale?: "en" | "ar";
    data?: Partial<StudioData>;
  } = {},
) {
  const session = makeSession("ACADEMY_OWNER", { permissions, capabilities });
  session.academy = {
    name: "Bright",
    displayName: "Bright",
    logoUrl: null,
    timezone: "Africa/Cairo",
  };
  const value: StudioData = {
    dashboard: dashboardFixture(),
    dashboardSettled: true,
    pendingReceipts: 0,
    newBookings: 0,
    papersWaiting: 0,
    seesOrders: true,
    seesBookings: true,
    refresh: () => {},
    ...data,
  };
  return render(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? arMessages : enMessages}>
      <AuthContext.Provider value={authValue(session)}>
        <StudioDataContext.Provider value={value}>{ui}</StudioDataContext.Provider>
      </AuthContext.Provider>
    </NextIntlClientProvider>,
  );
}

/** `{count}` and friends filled in: "Copy the link of {title}" with a title. */
export function filled(text: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.replace(`{${key}}`, String(value)),
    text,
  );
}
