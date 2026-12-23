import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import arMessages from "../../messages/ar.json";
import { AppShell } from "@/components/app-shell";
import { AuthProvider, useAuth } from "@/components/auth-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { ApiError } from "@/lib/api";
import { numeralLocale, setLatinDigits } from "@/lib/numerals";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace }),
  usePathname: () => "/",
}));

const getMe = vi.fn();
const exitAcademy = vi.fn();
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return { ...actual, getMe: () => getMe(), exitAcademy: () => exitAcademy(), logout: () => Promise.resolve({ ok: true }) };
});

function Leave() {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>leave</button>;
}

/** Mirrors the real tree: root layout supplies ThemeProvider, (app)/layout the auth + shell. */
function renderApp() {
  return render(
    <ThemeProvider>
      <NextIntlClientProvider locale="ar" messages={arMessages}>
        <AuthProvider>
          <AppShell>
            <p>dashboard</p>
          </AppShell>
          <Leave />
        </AuthProvider>
      </NextIntlClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  replace.mockClear();
  getMe.mockReset();
});

describe("AuthProvider route protection (AC-2.13)", () => {
  it("renders the shell once /auth/me resolves a session", async () => {
    getMe.mockResolvedValue({
      user: { id: "u1", fullName: "Owner Noor", email: "o@x.test" },
      role: "ACADEMY_OWNER",
      academyId: "a1",
      permissions: ["student.read"],
      locale: "ar",
    });

    renderApp();

    expect(await screen.findByTestId("sidebar")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("redirects to /login when there is no valid session", async () => {
    getMe.mockRejectedValue(new ApiError(401, "Unauthenticated."));

    renderApp();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it("remembers the page a visitor without a session was on, but not for one who signed out", async () => {
    window.history.replaceState(null, "", "/invoices?status=unpaid");
    getMe.mockRejectedValue(new ApiError(401, "Unauthenticated."));
    const first = renderApp();
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/invoices?status=unpaid")}`));
    first.unmount();

    replace.mockClear();
    getMe.mockResolvedValue({
      user: { id: "u1", fullName: "Owner Noor", email: "o@x.test" },
      role: "ACADEMY_OWNER",
      academyId: "a1",
      permissions: ["student.read"],
      locale: "ar",
    });
    renderApp();
    await screen.findByTestId("sidebar");
    await userEvent.click(screen.getByRole("button", { name: "leave" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(replace.mock.calls.every(([to]) => to === "/login")).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("does not sign anyone out over one dropped /auth/me — it asks again first", async () => {
    getMe
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({
        user: { id: "u1", fullName: "Owner Noor", email: "o@x.test" },
        role: "ACADEMY_OWNER",
        academyId: "a1",
        permissions: ["student.read"],
        locale: "ar",
      });

    renderApp();

    expect(await screen.findByTestId("sidebar", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(replace).not.toHaveBeenCalledWith("/login");
  });

  it("redirects to /login when a session idles out mid-use (any API 401)", async () => {
    getMe.mockResolvedValue({
      user: { id: "u1", fullName: "Owner Noor", email: "o@x.test" },
      role: "ACADEMY_OWNER",
      academyId: "a1",
      permissions: ["student.read"],
      locale: "ar",
    });
    renderApp();
    expect(await screen.findByTestId("sidebar")).toBeInTheDocument();

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "Unauthenticated." }), { status: 401 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { apiFetch } = await import("@/lib/api");
    await expect(apiFetch("/api/courses/products")).rejects.toThrow("Unauthenticated.");
    vi.unstubAllGlobals();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });
});

describe("AuthProvider — leaving an entered academy", () => {
  it("returns to the client's page with a full load, not the academy page it was on", async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", { configurable: true, value: { ...original, assign } });
    try {
      getMe.mockResolvedValue({
        user: { id: "u1", fullName: "Platform Admin", email: "a@x.test" },
        role: "SUPER_ADMIN",
        academyId: "acad-7",
        permissions: ["academy.read", "academy.enter", "student.read"],
        locale: "ar",
        capabilities: [],
        academy: { name: "Al-Furqan", displayName: "Al-Furqan", logoUrl: null },
      });
      exitAcademy.mockResolvedValue({ ok: true });

      renderApp();
      const banner = await screen.findByTestId("entered-academy");
      await userEvent.click(within(banner).getByRole("button"));

      await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin/clients/acad-7"));
      expect(exitAcademy).toHaveBeenCalledTimes(1);
      // The next page is the platform's panel: its loading screen is already in the panel's look.
      expect(localStorage.getItem("acq.workspace")).toBe("platform");
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});

describe("AuthProvider: which digits the workspace writes", () => {
  const me = (capabilities: string[]) => ({
    user: { id: "u1", fullName: "Owner Noor", email: "o@x.test" },
    role: "ACADEMY_OWNER",
    academyId: "a1",
    permissions: ["course.read"],
    capabilities,
    locale: "ar",
  });

  it("writes 0-9 for the Super Admin's own panel, and the academy's digits once inside one", async () => {
    const admin = { ...me([]), role: "SUPER_ADMIN", permissions: ["academy.read"], capabilities: null };
    getMe.mockResolvedValue({ ...admin, academyId: null });
    const panel = renderApp();
    await screen.findByTestId("sidebar");
    expect(new Intl.NumberFormat(numeralLocale("ar")).format(27)).toBe("27");
    panel.unmount();

    getMe.mockResolvedValue({ ...admin, capabilities: [] });
    renderApp();
    await screen.findByTestId("sidebar");
    expect(new Intl.NumberFormat(numeralLocale("ar")).format(27)).toBe("٢٧");
    setLatinDigits(false);
  });

  it("writes 0-9 for a course platform and keeps Arabic digits for a school", async () => {
    getMe.mockResolvedValue(me(["lms", "lms.only"]));
    const studio = renderApp();
    await screen.findByTestId("sidebar");
    expect(new Intl.NumberFormat(numeralLocale("ar")).format(27)).toBe("27");
    studio.unmount();

    getMe.mockResolvedValue(me(["lms"]));
    renderApp();
    await screen.findByTestId("sidebar");
    expect(new Intl.NumberFormat(numeralLocale("ar")).format(27)).toBe("٢٧");
    setLatinDigits(false);
  });
});
