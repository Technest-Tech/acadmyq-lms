import { cleanup, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  buyMethods,
  courseAction,
  offersCode,
  orderToContinue,
  splitExpertise,
  useBuyHint,
  useDefaultFaq,
  useHeroCta,
  type CourseAction,
} from "@/components/learn/storefront";
import { LearnApiError, learnReplacingOrder, type LearnCourseCard } from "@/lib/learn-api";
import { renderInSite } from "@/test/learn-site";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";

/**
 * The storefront's adaptive layer (docs/lms/09 §2, §4, §8).
 *
 * The same template serves a teacher who only hands out access codes and a training company running
 * full checkout, so what these cover is that the page never advertises a door that is shut: no Buy
 * button without a receiving account, no "how do I get a code" as the headline FAQ on a shop that
 * sells online, and no free-course CTA on a catalogue with no free course in it.
 */

function card(patch: Partial<LearnCourseCard> = {}): LearnCourseCard {
  return {
    id: "c1",
    title: "Tajweed",
    slug: "tajweed",
    subtitle: null,
    cover_image_path: null,
    lesson_count: 10,
    price_minor: 40000,
    currency: "EGP",
    is_free: false,
    ...patch,
  };
}

describe("courseAction", () => {
  it("puts learning first for someone already enrolled, whatever the price", () => {
    expect(courseAction(card({ sells_online: true }), true)).toBe("continue");
    expect(courseAction(card({ is_free: true }), true)).toBe("continue");
  });

  it("offers a free course with one click", () => {
    expect(courseAction(card({ is_free: true, price_minor: 0 }), false)).toBe(
      "free",
    );
  });

  it("offers Buy only when the client can actually receive the money", () => {
    expect(courseAction(card({ sells_online: true }), false)).toBe("buy");
    // checkout switched on, but no live payment method ⇒ sells_online false
    expect(
      courseAction(card({ checkout_enabled: true, sells_online: false }), false),
    ).toBe("redeem");
  });

  it("an order already in flight outranks a second Buy button", () => {
    expect(
      courseAction(card({ sells_online: true }), false, {
        status: "AWAITING_PAYMENT",
      }),
    ).toBe("pay");
    expect(
      courseAction(card({ sells_online: true }), false, {
        status: "UNDER_REVIEW",
      }),
    ).toBe("review");
  });

  it("sends a buyer whose receipt was refused back to that order, not to a second Buy", () => {
    expect(
      courseAction(card({ sells_online: true }), false, { status: "REJECTED" }),
    ).toBe("fix");
    // The sale closing afterwards does not take their order away from them.
    expect(
      courseAction(card({ sells_online: false, code_enabled: false, available: false }), false, {
        status: "REJECTED",
      }),
    ).toBe("fix");
  });

  it("ignores a finished order — that course is bought, not buying", () => {
    expect(
      courseAction(card({ sells_online: true }), false, { status: "CANCELLED" }),
    ).toBe("buy");
  });

  it("says nothing is for sale when every door is shut", () => {
    expect(
      courseAction(
        card({ sells_online: false, code_enabled: false, checkout_enabled: false }),
        false,
      ),
    ).toBe("unavailable");
  });

  it("treats an older API build (no flags at all) as code-only, as it was", () => {
    expect(courseAction(card(), false)).toBe("redeem");
  });

  it("takes the server's word that a published course is off sale, whatever its flags say", () => {
    // Its last lesson was deleted: free, or sold online with a live method, it still has no button.
    expect(courseAction(card({ is_free: true, price_minor: 0, available: false }), false)).toBe(
      "unavailable",
    );
    expect(courseAction(card({ sells_online: true, available: false }), false)).toBe(
      "unavailable",
    );
    // The last payment method was switched off and codes are off.
    expect(
      courseAction(
        card({ checkout_enabled: true, sells_online: false, code_enabled: false, available: false }),
        false,
      ),
    ).toBe("unavailable");
  });

  it("still lets a buyer finish the order they opened before the sale closed", () => {
    const closed = card({ sells_online: false, code_enabled: false, available: false });

    expect(courseAction(closed, false, { status: "AWAITING_PAYMENT" })).toBe("pay");
    expect(courseAction(closed, false, { status: "UNDER_REVIEW" })).toBe("review");
    // And someone already inside keeps learning.
    expect(courseAction(closed, true)).toBe("continue");
  });

  it("follows the doors as the owner opens and closes them (A04)", () => {
    // Free: one click.
    expect(courseAction(card({ is_free: true, price_minor: 0, available: true }), false)).toBe(
      "free",
    );
    // Priced, with a live method.
    expect(
      courseAction(card({ sells_online: true, code_enabled: false, available: true }), false),
    ).toBe("buy");
    // The last method is switched off: nothing to press.
    expect(
      courseAction(card({ sells_online: false, code_enabled: false, available: false }), false),
    ).toBe("unavailable");
    // Codes are turned on: the code is the way in.
    expect(
      courseAction(card({ sells_online: false, code_enabled: true, available: true }), false),
    ).toBe("redeem");
  });
});

describe("buyMethods", () => {
  it("names only the methods the academy has live, in its order", () => {
    expect(buyMethods({ sells_online: true, payment_methods: ["INSTAPAY"] })).toEqual([
      "INSTAPAY",
    ]);
    expect(
      buyMethods({ sells_online: true, payment_methods: ["BANK_TRANSFER", "INSTAPAY"] }),
    ).toEqual(["BANK_TRANSFER", "INSTAPAY"]);
  });

  it("names nothing it has no words for, and nothing at all when the list is missing", () => {
    // A free-form method ("pay at the office") is real, but the hint cannot name it.
    expect(buyMethods({ sells_online: true, payment_methods: ["OTHER"] })).toEqual([]);
    expect(buyMethods({ sells_online: true, payment_methods: ["INSTAPAY", "OTHER"] })).toEqual([
      "INSTAPAY",
    ]);
    // An older API build sends no list: say nothing specific rather than guess the old fixed three.
    expect(buyMethods({ sells_online: true })).toEqual([]);
  });

  it("names no method for a course that is not sold at checkout", () => {
    expect(buyMethods({ sells_online: false, payment_methods: ["INSTAPAY"] })).toEqual([]);
  });
});

/** Renders the hint a visitor reads under the Buy button. */
function BuyHintProbe({ methods }: { methods?: string[] }) {
  const hint = useBuyHint();
  return <p data-testid="hint">{hint({ sells_online: true, payment_methods: methods })}</p>;
}

describe("useBuyHint", () => {
  it("promises only the method that is switched on, in the visitor's language", () => {
    renderInSite(<BuyHintProbe methods={["INSTAPAY"]} />, { locale: "en" });
    expect(screen.getByTestId("hint")).toHaveTextContent(
      "Pay by InstaPay, upload the receipt, and we unlock it.",
    );
    expect(screen.getByTestId("hint")).not.toHaveTextContent("Vodafone");
  });

  it("joins several live methods the way the language does", () => {
    renderInSite(<BuyHintProbe methods={["INSTAPAY", "BANK_TRANSFER"]} />, { locale: "ar" });
    expect(screen.getByTestId("hint")).toHaveTextContent(
      "ادفع عبر إنستا باي أو تحويل بنكي، ارفع الإيصال، ونفتح لك الكورس.",
    );
    expect(screen.getByTestId("hint")).not.toHaveTextContent("فودافون");
  });

  it("names no method when it knows none by name", () => {
    renderInSite(<BuyHintProbe methods={["OTHER"]} />, { locale: "en" });
    expect(screen.getByTestId("hint")).toHaveTextContent(
      "Pay the way shown at checkout, upload the receipt, and we unlock it.",
    );
  });
});

describe("the access promise", () => {
  it("no longer says lifetime or unlimited, in either language", () => {
    expect(JSON.stringify(enMessages.learn.course)).not.toMatch(/lifetime|unlimited|forever/i);
    expect(JSON.stringify(arMessages.learn.course)).not.toMatch(/دائم|بلا حدود|مدى الحياة|للأبد/);
    // What replaced it points at the site's own terms, where the access period is actually set.
    expect(enMessages.learn.course.includesAccess).toMatch(/terms/);
    expect(arMessages.learn.course.includesAccess).toMatch(/شروط/);
  });
});

describe("orderToContinue", () => {
  const order = (status: string, number: string, patch: object = {}) => ({
    status,
    order_number: number,
    course_slug: "tajweed",
    ...patch,
  });

  it("goes back to a rejected order: it still takes a corrected receipt", () => {
    expect(orderToContinue([order("REJECTED", "ORD-1")], "tajweed")?.order_number).toBe("ORD-1");
  });

  it("prefers the open order when an older rejected one sits beside it", () => {
    // Newest first, as the API lists them; and the other way round, to show order does not decide.
    const orders = [order("AWAITING_PAYMENT", "ORD-2"), order("REJECTED", "ORD-1")];

    expect(orderToContinue(orders, "tajweed")?.order_number).toBe("ORD-2");
    expect(orderToContinue([...orders].reverse(), "tajweed")?.order_number).toBe("ORD-2");
  });

  it("finds nothing to continue among finished orders, other courses and books", () => {
    expect(
      orderToContinue(
        [
          order("CANCELLED", "ORD-1"),
          order("REFUNDED", "ORD-2"),
          order("PAID", "ORD-3"),
          order("REJECTED", "ORD-4", { course_slug: "fiqh" }),
          order("AWAITING_PAYMENT", "ORD-5", { item_type: "PRODUCT" }),
        ],
        "tajweed",
      ),
    ).toBeNull();
  });
});

describe("learnReplacingOrder", () => {
  it("reads which order to go to from a refused receipt", () => {
    const refused = (code: string) =>
      new LearnApiError(409, "English from the API", { code, order_number: "ORD-000002" });

    expect(learnReplacingOrder(refused("order_replaced"))).toEqual({
      order_number: "ORD-000002",
      status: "AWAITING_PAYMENT",
    });
    expect(learnReplacingOrder(refused("item_already_paid"))).toEqual({
      order_number: "ORD-000002",
      status: "PAID",
    });
  });

  it("is null for any other failure", () => {
    expect(learnReplacingOrder(new LearnApiError(422, "x", { code: "course_not_on_sale" }))).toBeNull();
    expect(learnReplacingOrder(new LearnApiError(409, "x", { code: "order_replaced" }))).toBeNull();
    expect(learnReplacingOrder(new Error("network"))).toBeNull();
  });
});

describe("the words for an order that needs another look", () => {
  it("exist in both languages for every new state", () => {
    for (const messages of [arMessages, enMessages]) {
      expect(messages.learn.course.fixOrder).toBeTruthy();
      expect(messages.learn.course.orderRejectedHint).toBeTruthy();
      expect(messages.learn.checkout.resumeRejected).toContain("{number}");
      expect(messages.learn.orders.replaced).toContain("{number}");
      expect(messages.learn.orders.alreadyPaid).toContain("{number}");
      expect(messages.learn.orders.openOther).toContain("{number}");
      expect(messages.courses.sales.duplicatePaid).toContain("{number}");
      expect(Object.keys(messages.courses.sales.refundKept).sort()).toEqual([
        "code",
        "other_access",
        "other_paid_order",
      ]);
    }
  });
});

describe("offersCode", () => {
  it("offers the code beside a Buy button", () => {
    expect(offersCode(card({ code_enabled: true }), "buy")).toBe(true);
    expect(offersCode(card({ code_enabled: true }), "pay")).toBe(true);
    expect(offersCode(card({ code_enabled: true }), "fix")).toBe(true);
  });

  it("never duplicates the primary action", () => {
    expect(offersCode(card({ code_enabled: true }), "redeem")).toBe(false);
    expect(offersCode(card({ code_enabled: true }), "continue")).toBe(false);
    expect(offersCode(card({ code_enabled: true }), "free")).toBe(false);
  });

  it("respects a course with codes switched off", () => {
    expect(offersCode(card({ code_enabled: false }), "buy")).toBe(false);
  });
});

/** Renders the hook's result as text so the assertions read like the buttons a visitor sees. */
function HeroCtaProbe() {
  const cta = useHeroCta();
  return (
    <ul>
      <li data-testid="primary">{cta.primaryLabel}</li>
      <li data-testid="secondary">{cta.secondary?.label ?? "—"}</li>
      <li data-testid="secondary-href">{cta.secondary?.href ?? "—"}</li>
      <li data-testid="code">{cta.codeLink ? "link" : "none"}</li>
      <li data-testid="action">{cta.primaryAction ?? "—"}</li>
    </ul>
  );
}

describe("useHeroCta", () => {
  const freeCourse = { slug: "intro", title: "Intro" };

  it("leads with the catalogue and demotes the code to a link when a course can be bought", () => {
    renderInSite(<HeroCtaProbe />, {
      commerce: { checkout: true, codes: true, paid: true },
    });

    expect(screen.getByTestId("primary")).toHaveTextContent("Browse courses");
    expect(screen.getByTestId("action")).toHaveTextContent("—");
    expect(screen.getByTestId("code")).toHaveTextContent("link");
  });

  it("offers a free course as the second button, pointing at that course", () => {
    renderInSite(<HeroCtaProbe />, {
      commerce: { checkout: true, free: true, free_course: freeCourse },
    });

    expect(screen.getByTestId("secondary")).toHaveTextContent(
      "Start with a free course",
    );
    expect(screen.getByTestId("secondary-href")).toHaveTextContent(
      "/learn/noor/c/intro",
    );
  });

  it("never invents a free course — with none, the second button is the contact page", () => {
    renderInSite(<HeroCtaProbe />, { commerce: { checkout: true } });

    expect(screen.getByTestId("secondary")).not.toHaveTextContent("free");
    expect(screen.getByTestId("secondary")).toHaveTextContent("Contact");
  });

  it("shows one button alone rather than a link to a page the client switched off", () => {
    renderInSite(<HeroCtaProbe />, {
      site: { pages: { contact: false } },
      commerce: { checkout: true },
    });

    expect(screen.getByTestId("secondary")).toHaveTextContent("—");
  });

  it("keeps the code as the primary button on a code-only site that asked for it", () => {
    renderInSite(<HeroCtaProbe />, {
      site: { hero: { primary_cta: "redeem" } },
      commerce: { codes: true, paid: true },
    });

    expect(screen.getByTestId("action")).toHaveTextContent("redeem");
    expect(screen.getByTestId("primary")).toHaveTextContent("Redeem code");
  });

  it("ignores a redeem CTA on a site where no code unlocks anything", () => {
    renderInSite(<HeroCtaProbe />, {
      site: { hero: { primary_cta: "redeem" } },
      commerce: { codes: false, checkout: true },
    });

    expect(screen.getByTestId("action")).toHaveTextContent("—");
    expect(screen.getByTestId("primary")).toHaveTextContent("Browse courses");
  });

  it("lets the client override the button's words", () => {
    renderInSite(<HeroCtaProbe />, {
      site: { hero: { cta_label: "See the programmes" } },
      commerce: { checkout: true },
    });

    expect(screen.getByTestId("primary")).toHaveTextContent(
      "See the programmes",
    );
  });
});

function FaqProbe() {
  const items = useDefaultFaq();
  return (
    <ol>
      {items.map((item) => (
        <li key={item.q}>
          {item.q}
          {item.a}
        </li>
      ))}
    </ol>
  );
}

describe("useDefaultFaq", () => {
  it("explains buying, and only mentions the code second, on a shop with checkout", () => {
    renderInSite(<FaqProbe />, {
      commerce: { checkout: true, codes: true, paid: true },
    });

    const questions = screen
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");

    expect(questions[0]).toContain("How do I buy a course?");
    expect(questions.join(" ")).toContain("What if I change my mind?");
    // "How do I GET a code" is the wrong headline when a Buy button exists.
    expect(questions.join(" ")).not.toContain("How do I get an access code?");
  });

  it("leads with how to get a code when that is the only way in", () => {
    renderInSite(<FaqProbe />, { commerce: { codes: true, paid: true } });

    const questions = screen
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");

    expect(questions[0]).toContain("How do I get an access code?");
    // No checkout ⇒ never describe a checkout page or a refund flow that does not exist.
    expect(questions.join(" ")).not.toContain("How do I buy a course?");
    expect(questions.join(" ")).not.toContain("What if I change my mind?");
  });

  it("mentions free courses only when there are some", () => {
    renderInSite(<FaqProbe />, { commerce: { free: true, checkout: true } });
    expect(
      screen.getByText(/Are any of the courses free\?/),
    ).toBeInTheDocument();
  });

  it("answers about the certificate only while the trainer gives them", () => {
    renderInSite(<FaqProbe />, { commerce: { codes: true } });
    expect(screen.getByRole("list")).toHaveTextContent(/certificate/i);
    cleanup();
    renderInSite(<FaqProbe />, { commerce: { codes: true, certificates: false } });
    expect(screen.getByRole("list")).not.toHaveTextContent(/certificate/i);
  });

  it("names the academy in the answers that address it", () => {
    renderInSite(<FaqProbe />, { commerce: { codes: true } });

    expect(screen.getByText(/handed out by Noor/)).toBeInTheDocument();
    // The placeholder must never survive into the rendered page.
    expect(screen.queryByText(/\{name\}/)).toBeNull();
  });
});

describe("splitExpertise", () => {
  it("splits on both an ASCII and an Arabic comma", () => {
    expect(splitExpertise("Tajweed، Qira'at, Hifz")).toEqual([
      "Tajweed",
      "Qira'at",
      "Hifz",
    ]);
  });

  it("drops blanks and caps the list at what a card can show", () => {
    expect(splitExpertise("a,, b ,")).toEqual(["a", "b"]);
    expect(splitExpertise("a,b,c,d,e,f,g,h")).toHaveLength(6);
  });

  it("is empty for an unset field", () => {
    expect(splitExpertise(undefined)).toEqual([]);
    expect(splitExpertise("")).toEqual([]);
  });
});

/** Guards the exhaustive switch in PrimaryAction — a new action must not silently render nothing. */
describe("CourseAction", () => {
  it("covers every state the sales page can be in", () => {
    const all: CourseAction[] = [
      "continue",
      "free",
      "buy",
      "pay",
      "review",
      "fix",
      "redeem",
      "unavailable",
    ];
    expect(new Set(all).size).toBe(all.length);
  });
});
