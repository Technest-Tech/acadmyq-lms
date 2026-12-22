import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import arMessages from "../../../../messages/ar.json";
import { renderInSite } from "@/test/learn-site";
import { LearnPrice } from "./course-card";

/** The one price every card and page of the learner site draws. */

const COURSE = { available: true, is_free: false, price_minor: 25000, currency: "EGP" };
const show = (patch = {}) => renderInSite(<LearnPrice course={{ ...COURSE, ...patch }} />, { locale: "ar" });

describe("the price of a course or a book", () => {
  it("crosses out the price before the discount, and names it to a screen reader", () => {
    show({ compare_at_minor: 40000 });
    const before = document.querySelector("s")!;
    expect(before).toHaveTextContent(/٤٠٠|400/);
    expect(before).toHaveTextContent(arMessages.learn.catalog.priceBefore);
    expect(before).not.toHaveTextContent(/٢٥٠|250/);
    expect(document.body).toHaveTextContent(/٢٥٠|250/);
  });

  it("crosses out nothing when the server sends no price before", () => {
    show({ compare_at_minor: null });
    expect(document.querySelector("s")).toBeNull();
  });

  it("shows neither price on something nobody can buy", () => {
    show({ available: false, compare_at_minor: 40000 });
    expect(screen.getByText(arMessages.learn.catalog.notOnSale)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/٤٠٠|400|٢٥٠|250/);
  });
});
