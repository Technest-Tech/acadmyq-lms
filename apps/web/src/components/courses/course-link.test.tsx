import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import arMessages from "../../../messages/ar.json";
import { CourseLink, shareableUrl } from "./course-link";

// The public address of a published course, as the editor and the course list show it: readable,
// one press to copy, one to open. The address itself always comes from the server.

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="ar" messages={arMessages}>
    {node}
  </NextIntlClientProvider>
);

describe("CourseLink", () => {
  it("shows the address without its scheme, copies all of it and opens it in a new tab", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(wrap(<CourseLink url="https://studio.acadmyq.com/c/drawing-basics" />));

    expect(screen.getByText("studio.acadmyq.com/c/drawing-basics")).toBeInTheDocument();
    const open = screen.getByRole("link", { name: "فتح صفحة الدورة" });
    expect(open).toHaveAttribute("href", "https://studio.acadmyq.com/c/drawing-basics");
    expect(open).toHaveAttribute("target", "_blank");

    await userEvent.click(screen.getByRole("button", { name: "نسخ رابط الدورة" }));
    expect(writeText).toHaveBeenCalledWith("https://studio.acadmyq.com/c/drawing-basics");
    expect(await screen.findByRole("button", { name: "تم النسخ" })).toBeInTheDocument();
  });

  it("keeps only the two buttons where there is no room for the address", () => {
    render(wrap(<CourseLink url="https://studio.acadmyq.com/c/drawing-basics" compact />));

    expect(screen.queryByText("studio.acadmyq.com/c/drawing-basics")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "نسخ رابط الدورة" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "فتح صفحة الدورة" })).toBeInTheDocument();
  });

  it("turns an in-app path into an address that works outside the panel", () => {
    expect(shareableUrl("/learn/studio/c/drawing-basics")).toBe(`${window.location.origin}/learn/studio/c/drawing-basics`);
    expect(shareableUrl("https://studio.acadmyq.com/c/x")).toBe("https://studio.acadmyq.com/c/x");
  });
});
