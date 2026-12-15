import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import { authValue, makeSession } from "@/test/auth";
import enMessages from "../../../../../../messages/en.json";
import { DeletedClientsScreen } from "./screen";

// /admin/clients/deleted — the clients that were deleted and can come back.

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listDeletedClients: vi.fn(),
  restoreClient: vi.fn(),
}));

import * as api from "@/lib/api";

const gone = {
  id: "c1",
  name: "Gone Academy",
  client_type: "MANAGEMENT",
  status: "SUSPENDED",
  suspended_reason: null,
  default_currency: "EGP",
  timezone: "Africa/Cairo",
  subdomain: null,
  created_at: "2026-01-01T00:00:00Z",
  owner_email: "owner@gone.test",
  owner_name: "Owner",
  owner_phone: null,
  student_count: 61,
  teacher_count: 12,
  last_login_at: null,
  lessons_this_month: 0,
  modules: [],
  deleted_at: "2026-12-15T10:00:00+02:00",
  deleted_by_name: "Ahmed",
  status_before_delete: "ACTIVE",
} as unknown as api.ClientDirectoryEntry;

const wrap = (permissions: string[]) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    <AuthContext.Provider value={authValue(makeSession("SUPER_ADMIN", { permissions }))}>
      <ToastProvider>
        <DeletedClientsScreen />
      </ToastProvider>
    </AuthContext.Provider>
  </NextIntlClientProvider>
);

describe("DeletedClientsScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listDeletedClients).mockResolvedValue({ clients: [gone] });
    vi.mocked(api.restoreClient).mockResolvedValue({ ok: true, status: "ACTIVE" });
  });

  it("lists a deleted client with its size, where it stood and who deleted it", async () => {
    render(wrap(["academy.read", "academy.delete"]));

    const row = await screen.findByTestId("deleted-client-row-c1");
    expect(within(row).getByText("Gone Academy")).toBeInTheDocument();
    expect(within(row).getByText(/Was: Active/)).toBeInTheDocument();
    expect(within(row).getByText("61 students · 12 teachers")).toBeInTheDocument();
    expect(within(row).getAllByText(/Ahmed/).length).toBeGreaterThan(0);
  });

  it("restores after a confirmation and reloads the list, without opening the client", async () => {
    const user = userEvent.setup();
    render(wrap(["academy.read", "academy.delete"]));

    await user.click(await screen.findByTestId("deleted-client-restore-c1"));
    expect(api.restoreClient).not.toHaveBeenCalled();
    vi.mocked(api.listDeletedClients).mockResolvedValue({ clients: [] });
    await user.click(screen.getByTestId("deleted-client-restore-confirm"));

    await waitFor(() => expect(api.restoreClient).toHaveBeenCalledWith("c1"));
    expect(await screen.findByText("No deleted clients.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the list but no Restore without academy.delete", async () => {
    render(wrap(["academy.read"]));

    await screen.findByTestId("deleted-client-row-c1");
    expect(screen.queryByTestId("deleted-client-restore-c1")).toBeNull();
  });
});
