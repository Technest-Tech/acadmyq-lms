import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { learnerDetailFixture, learnerRowFixture } from "@/components/studio/learners/testing";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../../../messages/ar.json";
import { LmsLearnersScreen } from "./screen";

// `/lms/learners`: the studio's learners for a course platform; a school that also sells courses
// keeps the page it has, on the same calls.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourseLearners: vi.fn(),
  getCourseLearner: vi.fn(),
  setLearnerStatus: vi.fn(),
  setEnrollmentStatus: vi.fn(),
}));

import * as api from "@/lib/api";

const words = arMessages.courses.learners;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listCourseLearners).mockResolvedValue({ learners: [learnerRowFixture()] });
  vi.mocked(api.getCourseLearner).mockResolvedValue(learnerDetailFixture());
  vi.mocked(api.setLearnerStatus).mockResolvedValue({ ok: true, status: "BLOCKED" });
});

const at = (capabilities: string[]) =>
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), <LmsLearnersScreen />));

describe("/lms/learners", () => {
  it("is the studio's learners for a course platform", async () => {
    at(STUDIO_CAPABILITIES);
    expect(await screen.findByTestId("studio-learners-table")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(arMessages.studio.nav.lmsLearners);
  });

  it("stays the page a school that also sells courses has: block from the row, access in the window", async () => {
    const user = userEvent.setup();
    at(["invoicing", "payroll", "lms"]);
    expect(await screen.findByText("Mona Adel")).toBeInTheDocument();
    expect(screen.queryByTestId("studio-learners")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(words.title);

    await user.click(screen.getByRole("button", { name: words.block }));
    expect(api.setLearnerStatus).toHaveBeenCalledWith("l1", "BLOCKED");
    expect(await screen.findByText(words.blocked_msg)).toBeInTheDocument();

    // A refusal used to pass in silence here.
    vi.mocked(api.setEnrollmentStatus).mockRejectedValue(new Error("No connection"));
    await user.click(await screen.findByText("Mona Adel"));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByRole("button", { name: words.revoke }));
    expect(api.setEnrollmentStatus).toHaveBeenCalledWith("l1", "c1", "REVOKED");
    expect(await within(dialog).findByText("No connection")).toBeInTheDocument();
  });
});
