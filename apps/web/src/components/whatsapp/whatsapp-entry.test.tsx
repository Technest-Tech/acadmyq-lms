import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WhatsAppEntry } from "./whatsapp-entry";

// Who gets the new WhatsApp page. It is for the owner of an academy with the desks; every other
// academy, and that academy's own staff, keep the page they always had.

const auth = vi.hoisted(() => ({ perms: new Set<string>(), capabilities: [] as string[] | null, role: "ACADEMY_OWNER", query: "" }));

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(auth.query) }));
vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ can: (p: string) => auth.perms.has(p), session: { role: auth.role, academyId: "a1", capabilities: auth.capabilities } }),
}));
vi.mock("@/components/whatsapp/whatsapp-page", () => ({ WhatsAppPage: () => <div data-testid="old-page" /> }));
vi.mock("@/components/whatsapp/hub/whatsapp-hub", () => ({ WhatsAppHub: () => <div data-testid="new-page" /> }));

const shows = () => {
  const { unmount } = render(<WhatsAppEntry />);
  const page = screen.queryByTestId("new-page") ? "new" : screen.queryByTestId("old-page") ? "old" : "none";
  unmount();
  return page;
};

describe("WhatsAppEntry", () => {
  beforeEach(() => {
    auth.perms = new Set(["settings.manage", "student.update"]);
    auth.capabilities = ["whatsapp.automation", "whatsapp.group_reminders", "whatsapp.desks"];
    auth.role = "ACADEMY_OWNER";
    auth.query = "";
  });

  it("gives the new page to the owner of an academy with the desks, and to the Super Admin inside it", () => {
    expect(shows()).toBe("new");
    auth.role = "SUPER_ADMIN";
    expect(shows()).toBe("new");
  });

  it("leaves every other academy on the page it had", () => {
    auth.capabilities = ["whatsapp.automation", "whatsapp.group_reminders", "whatsapp.assistant", "centre", "groups"];
    expect(shows()).toBe("old");
    auth.capabilities = ["whatsapp.automation"];
    expect(shows()).toBe("old");
    auth.capabilities = [];
    expect(shows()).toBe("old");
    // No capability list at all is not a yes to an opt-in.
    auth.capabilities = null;
    expect(shows()).toBe("old");
  });

  it("leaves the academy's own staff on the old page", () => {
    auth.role = "MANAGER";
    expect(shows()).toBe("old");
    auth.role = "SUPERVISOR";
    auth.perms = new Set(["student.update"]);
    expect(shows()).toBe("old");
  });

  it("opens the old page for the owner who asks for it", () => {
    auth.query = "old=1";
    expect(shows()).toBe("old");
  });
});
