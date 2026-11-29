import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuardianRow } from "@/lib/api";
import { makeSession, withAuth } from "@/test/auth";
import { FamilyBook } from "./family-book";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));

const listGuardians = vi.fn();
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listGuardians: (q: unknown) => listGuardians(q),
}));

/** 40 families, served the way the API pages them. */
const FAMILIES: GuardianRow[] = Array.from({ length: 40 }, (_, i) => ({
  id: `g${i + 1}`,
  full_name: `Family ${String(i + 1).padStart(2, "0")}`,
  whatsapp_phone: "+201000000000",
  country: null,
  currency: "EGP",
  notes: null,
  deleted_at: null,
  created_at: "2026-11-01T00:00:00Z",
  children_count: 1,
  children: [{ id: `s${i + 1}`, full_name: `Child ${i + 1}`, status: "REGULAR" }],
}));

const session = makeSession("ACADEMY_OWNER", { permissions: ["guardian.read"] });

describe("FamilyBook — keeps the desk's place (Lingo 2026-11-29)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    listGuardians.mockImplementation(({ page = 1, pageSize = 12 }: { page?: number; pageSize?: number }) =>
      Promise.resolve({ rows: FAMILIES.slice((page - 1) * pageSize, page * pageSize), total: FAMILIES.length, page, pageSize }),
    );
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => window.sessionStorage.clear());

  it("comes back from a family on the same pages, with that family in view", async () => {
    const user = userEvent.setup();
    const first = render(withAuth(session, <FamilyBook filter={{}} onNew={() => {}} />));
    expect(await screen.findAllByTestId("family-card")).toHaveLength(12);
    await user.click(screen.getByTestId("family-load-more"));
    await waitFor(() => expect(screen.getAllByTestId("family-card")).toHaveLength(24));
    await user.click(screen.getByTestId("family-load-more"));
    await waitFor(() => expect(screen.getAllByTestId("family-card")).toHaveLength(36));

    await user.click(screen.getByText("Family 30"));
    expect(push).toHaveBeenCalledWith("/guardians/g30");
    first.unmount();

    listGuardians.mockClear();
    render(withAuth(session, <FamilyBook filter={{}} onNew={() => {}} />));
    await waitFor(() => expect(screen.getAllByTestId("family-card")).toHaveLength(36));
    // One request for the three pages shown, not three — and none for page one alone.
    expect(listGuardians).toHaveBeenCalledTimes(1);
    expect(listGuardians.mock.calls[0]![0]).toMatchObject({ page: 1, pageSize: 96 });
    const card = document.querySelector('[data-family="g30"]');
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1));
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0]).toBe(card);

    // "Show more" carries on after them.
    await user.click(screen.getByTestId("family-load-more"));
    await waitFor(() => expect(screen.getAllByTestId("family-card")).toHaveLength(40));
    expect(listGuardians.mock.calls.at(-1)![0]).toMatchObject({ page: 4, pageSize: 12 });
  });

  it("keeps the search, and starts over for another segment", async () => {
    const user = userEvent.setup();
    const first = render(withAuth(session, <FamilyBook filter={{}} onNew={() => {}} />));
    await screen.findAllByTestId("family-card");
    await user.type(screen.getByTestId("family-search"), "Family 0");
    await waitFor(() => expect(listGuardians.mock.calls.at(-1)![0]).toMatchObject({ search: "Family 0" }));
    first.unmount();

    const again = render(withAuth(session, <FamilyBook filter={{}} onNew={() => {}} />));
    expect(screen.getByTestId("family-search")).toHaveValue("Family 0");
    await screen.findAllByTestId("family-card");
    expect(listGuardians.mock.calls.at(-1)![0]).toMatchObject({ search: "Family 0" });
    again.unmount();

    render(withAuth(session, <FamilyBook filter={{ family: "multi" }} onNew={() => {}} />));
    expect(screen.getByTestId("family-search")).toHaveValue("");
  });
});
