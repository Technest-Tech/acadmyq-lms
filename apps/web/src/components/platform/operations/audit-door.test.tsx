import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { makeSession, withAuth } from "@/test/auth";
import { AuditDoor } from "./audit-door";

const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

beforeEach(() => replace.mockClear());

it("keeps an academy's own log where it was", () => {
  render(withAuth(makeSession("ACADEMY_OWNER", { permissions: ["audit.read"] }), <AuditDoor>the log</AuditDoor>));
  expect(screen.getByText("the log")).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
});

it("takes the platform's own account to the panel's log", async () => {
  render(withAuth(makeSession("SUPER_ADMIN", { permissions: ["audit.read"] }), <AuditDoor>the log</AuditDoor>));
  expect(screen.queryByText("the log")).not.toBeInTheDocument();
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/admin/operations?tab=log"));
});
