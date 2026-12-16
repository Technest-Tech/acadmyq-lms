import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { PriceBook } from "./pricing";
import {
  describeSelection,
  selectionFrom,
} from "@/content/marketing/selection";
it("opens monthly on the cheapest tier in reading order", () => {
  render(<PriceBook ar={false} />);
  const radios = screen.getAllByRole("radio");
  expect(radios[0]).toBeChecked();
  expect(radios[2]).toBeChecked();
  expect(
    radios
      .slice(2)
      .map((r) => r.parentElement?.textContent?.match(/Up to (\d+)/)?.[1]),
  ).toEqual(["50", "100", "200", "400"]);
  expect(screen.getByRole("textbox")).toHaveValue("50");
  expect(screen.getByRole("switch")).not.toBeChecked();
  expect(
    screen.getByRole("link", { name: "Request subscription" }),
  ).toHaveAttribute(
    "href",
    "/contact?intent=subscribe&students=50&annual=0&wa=0",
  );
});
it("keeps the annual add-on and actual Arabic count for both actions", () => {
  render(<PriceBook ar />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "٨١" } });
  fireEvent.click(screen.getByRole("radio", { name: /سنوي/ }));
  fireEvent.click(screen.getByRole("switch"));
  for (const intent of ["subscribe", "trial"]) {
    const a = screen.getByRole("link", {
      name: intent === "trial" ? /جرّب/ : /اطلب/,
    });
    const url = new URL(a.getAttribute("href")!, "http://localhost");
    expect(url.searchParams.get("intent")).toBe(intent);
    const choice = selectionFrom(Object.fromEntries(url.searchParams));
    expect(choice).toEqual({ students: 81, annual: true, wa: true });
    expect(describeSelection(choice!, "ar").quote.total).toBe(1299000);
  }
});
it("rejects invalid counts and ambiguous input, ignores client supplied totals", () => {
  render(<PriceBook ar />);
  for (const value of ["", "0", "-1", "1.2", "10000001", "1e2"]) {
    fireEvent.change(screen.getByRole("textbox"), { target: { value } });
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("link", { name: /اطلب/ })).not.toHaveAttribute(
      "href",
    );
  }
  expect(selectionFrom({ students: ["1", "2"] })).toBeUndefined();
  expect(selectionFrom({ students: "80", wa: "yes" })).toBeUndefined();
  expect(
    describeSelection(selectionFrom({ students: "401", total: "1" })!, "en")
      .quote.total,
  ).toBe(259900);
});
it("restores the original choices for editing", () => {
  render(<PriceBook ar initial={{ students: 81, annual: true, wa: true }} />);
  expect(screen.getByRole("textbox")).toHaveValue("81");
  expect(screen.getByRole("switch")).toBeChecked();
  expect(screen.getByRole("radio", { name: /سنوي/ })).toBeChecked();
});
