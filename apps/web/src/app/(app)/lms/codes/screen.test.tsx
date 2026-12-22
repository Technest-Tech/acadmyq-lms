import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codeCourseFixture, codeFixture } from "@/components/studio/codes/testing";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../../../messages/ar.json";
import { LmsCodesScreen } from "./screen";

// `/lms/codes`: the studio's access codes for a course platform; a school that also sells courses
// keeps the page and the form it has, on the same calls.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCodes: vi.fn(),
  listCourses: vi.fn(),
  generateCodes: vi.fn(),
  updateCode: vi.fn(),
  deleteCode: vi.fn(),
}));

import * as api from "@/lib/api";

const words = arMessages.courses.codes;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCodes).mockResolvedValue({ codes: [codeFixture()] });
  vi.mocked(api.listCourses).mockResolvedValue({ rows: [codeCourseFixture()], total: 1, page: 1, pageSize: 100 } as never);
  vi.mocked(api.generateCodes).mockResolvedValue({ codes: [{ id: "n1", code: "NEWW-1111" }] });
  vi.mocked(api.updateCode).mockResolvedValue({ ok: true });
  vi.mocked(api.deleteCode).mockResolvedValue({ ok: true });
});

const at = (capabilities: string[]) =>
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), <LmsCodesScreen />));

describe("/lms/codes", () => {
  it("is the studio's access codes for a course platform", async () => {
    at(STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-codes-table")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(arMessages.studio.nav.lmsCodes);
  });

  it("stays the page a school that also sells courses has: thirty single-use codes at a time by default", async () => {
    const user = userEvent.setup();
    at(["invoicing", "payroll", "lms"]);
    expect(await screen.findByText("K7F3-QD9M")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-codes")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(words.title);

    await user.click(screen.getByRole("button", { name: words.active }));
    expect(api.updateCode).toHaveBeenCalledWith("k1", { is_active: false });

    await user.click(screen.getByRole("button", { name: words.generate }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ }));
    await user.click(within(dialog).getByRole("button", { name: words.form.submit }));
    expect(api.generateCodes).toHaveBeenLastCalledWith({ course_ids: ["c1"], count: 30, max_redemptions: 1, expires_at: null, label: null });
  });

  it("keeps the old form's own limits: a shared code has none, a batch stops at five hundred", async () => {
    const user = userEvent.setup();
    at(["invoicing", "payroll", "lms"]);
    await screen.findByText("K7F3-QD9M");
    await user.click(screen.getByRole("button", { name: words.generate }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /Tajweed basics/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: new RegExp(words.form.singleUse.slice(0, 10)) }));
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "900" } });
    await user.click(within(dialog).getByRole("button", { name: words.form.submit }));
    expect(api.generateCodes).toHaveBeenLastCalledWith({ course_ids: ["c1"], count: 500, max_redemptions: null, expires_at: null, label: null });
  });
});
