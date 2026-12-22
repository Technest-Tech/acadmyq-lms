import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "@/components/studio/testing";
import { orderRowFixture, summaryFixture } from "@/components/studio/orders/testing";
import { makeSession, withAuth } from "@/test/auth";
import arMessages from "../../../../../messages/ar.json";
import { LmsSalesScreen } from "./screen";

// `/lms/sales`: the studio's orders for a course platform; a school that also sells courses keeps
// the sales desk it has, opening on the same queue as before.

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  listCourseOrders: vi.fn(),
  getCourseSalesSummary: vi.fn(),
  listCourses: vi.fn(),
}));

import * as api from "@/lib/api";

beforeEach(() => {
  vi.mocked(api.listCourseOrders).mockReset().mockResolvedValue({ rows: [orderRowFixture()], total: 1, page: 1, pageSize: 25 });
  vi.mocked(api.getCourseSalesSummary).mockReset().mockResolvedValue(summaryFixture({ orders: 1, under_review: 1 }));
  vi.mocked(api.listCourses).mockReset().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 } as never);
});

const at = (capabilities: string[]) =>
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions: TRAINER_PERMISSIONS, capabilities }), <LmsSalesScreen />));

describe("/lms/sales", () => {
  it("is the studio's orders for a course platform", async () => {
    at(STUDIO_CAPABILITIES);

    expect(await screen.findByTestId("studio-orders-table")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(arMessages.studio.nav.lmsSales);
  });

  it("stays the sales desk for a school that also sells courses", async () => {
    at(["invoicing", "payroll", "lms"]);

    expect(await screen.findAllByText("Mona Adel")).not.toHaveLength(0);
    expect(screen.queryByTestId("studio-orders")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(arMessages.courses.sales.title);
    expect(screen.getByRole("link", { name: arMessages.courses.payments.title })).toHaveAttribute("href", "/lms/payments");
    expect(vi.mocked(api.listCourseOrders).mock.lastCall![0]).toMatchObject({ filter: { needs_action: "1" }, page: 1, pageSize: 25 });
  });
});
