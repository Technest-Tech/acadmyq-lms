import { existsSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { market, moneyParts, priceFor } from "@/content/marketing/market";
import { siteCopy } from "@/content/marketing/v3";
import { PIECES } from "./alive";
import { place, ringSize, slotOf } from "./fan-wheel";
import { Home } from "./home";
import { GO } from "./links";
import { AcademyPage, CoursesPage } from "./product";
import { Preview } from "./templates/shared";
import { SlotPicker } from "./templates/slot-picker";
import { Templates } from "./templates-page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ refresh: vi.fn() }),
}));

const ar = siteCopy("ar");
const en = siteCopy("en");
const hrefs = () =>
  [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));

/** Every string in the copy, with its path. */
function strings(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([k, v]) =>
      strings(v, path + "/" + k),
    );
  return [];
}

describe("the price block", () => {
  it.each([10, 50, 60, 200, 400, 800])(
    "shows the price book's figure for %i students, monthly and yearly",
    (students) => {
      render(<Home t={ar} ar />);
      fireEvent.change(screen.getByRole("slider"), {
        target: { value: String(students) },
      });
      const shown = () => document.querySelector("#pricing")!.textContent;
      expect(shown()).toContain(
        moneyParts(priceFor(students, false).total, "ar").amount,
      );
      fireEvent.click(screen.getByRole("button", { name: /سنوي/ }));
      expect(shown()).toContain(
        moneyParts(priceFor(students, true).total, "ar").amount,
      );
      expect(hrefs()).toContain(
        `/contact?intent=trial&students=${students}&annual=1&wa=0`,
      );
    },
  );

  it("opens on the plan carried back from the trial form, however large", () => {
    render(<Home t={en} ar={false} price={{ students: 1500, annual: true }} />);
    expect(screen.getByRole("slider")).toHaveValue("1500");
    expect(document.querySelector("#pricing")!.textContent).toContain(
      moneyParts(priceFor(1500, true).total, "en").amount,
    );
  });

  it("names no price for the course platform while it is undecided", () => {
    render(<CoursesPage t={ar} ar />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(document.querySelector("#pricing")!.textContent).toContain(
      ar.home.pricing.coursesPrice,
    );
  });
});

describe("the two products stay two products", () => {
  it("sends the academy page to the academy trial only", () => {
    render(<AcademyPage t={ar} ar />);
    expect(hrefs()).toContain(GO.trialAcademy);
    expect(hrefs()).not.toContain(GO.trialCourses);
  });

  it("sends the course page to the course trial only", () => {
    render(<CoursesPage t={en} ar={false} />);
    expect(hrefs()).toContain(GO.trialCourses);
    expect(hrefs()).not.toContain(GO.trialAcademy);
  });
});

describe("the templates", () => {
  it("lists the three with a link to each preview", () => {
    render(<Templates t={en} />);
    for (const { slug } of en.templates.list)
      expect(hrefs()).toContain(`/templates/${slug}`);
  });

  it("says a preview is a sample and offers the course trial", () => {
    render(
      <Preview slug="sanad" t={ar} ar color="#000">
        <p />
      </Preview>,
    );
    expect(screen.getByText(/نسخة تجريبية من قالب سند/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: ar.templates.use }),
    ).toHaveAttribute("href", GO.trialCourses);
  });

  it("books the time that was picked", () => {
    render(<SlotPicker />);
    fireEvent.click(screen.getByRole("button", { name: "السبت 5:00 م" }));
    expect(
      screen.getByRole("link", { name: "احجز السبت 5:00 م" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(1);
  });
});

describe("the words", () => {
  it("has the same places in both languages", () => {
    const paths = (copy: unknown) => strings(copy).map(([path]) => path);
    expect(paths(en)).toEqual(paths(ar));
  });

  it("types none of our own prices, and no emoji", () => {
    const ours = [
      ...market.plans.map((plan) => plan.monthly),
      market.courses.firstYearMinor,
    ].map((minor) => moneyParts(minor, "en").amount);
    for (const [path, text] of [...strings(ar), ...strings(en)]) {
      expect(text, path).not.toMatch(/\p{Extended_Pictographic}/u);
      for (const price of ours) expect(text, path).not.toContain(price);
    }
  });

  it("never promises that screen recording is blocked", () => {
    const [, answer] = ar.coursesPage.faq.find(([q]) => q.includes("تصوير"))!;
    expect(answer).toMatch(/لا يوجد نظام يمنعه/);
  });
});

describe("the wheel of phones under the hero", () => {
  const spot = (k: number) => {
    const [x, y, r] = place(k)
      .match(/-?\d+\.\d+(?=px \*|px \+|deg)/g)!
      .map(Number);
    return [Math.round(x!), Math.round(y!), r];
  };

  it("starts on the approved design's heights and leans, evenly apart", () => {
    expect([-2, -1, 0, 1, 2].map(spot)).toEqual([
      [-644, 100, -15],
      [-322, 30, -7.5],
      [0, 0, 0],
      [322, 30, 7.5],
      [644, 100, 15],
    ]);
  });

  it("holds whole rounds of the set, so the order never breaks", () => {
    expect([3, 5].map(ringSize)).toEqual([12, 10]);
  });

  it("brings a phone that leaves on the right back on the left", () => {
    expect(slotOf(4, 0.9, 10)).toBeCloseTo(4.9);
    expect(slotOf(4, 1.1, 10)).toBeCloseTo(-4.9);
    expect(slotOf(0, -0.5, 10)).toBeCloseTo(-0.5);
  });

  it("is one picture with a name, whatever number of phones it holds", () => {
    render(<Home t={ar} ar />);
    const fan = screen.getByRole("img", { name: ar.home.hero.fan });
    expect(fan.children).toHaveLength(10);
    expect(fan.querySelectorAll("a, button, input")).toHaveLength(0);
  });
});

describe("the moving drawings", () => {
  it("are the approved pictures until their parts have loaded", () => {
    render(<Home t={ar} ar />);
    const pictures = [...document.querySelectorAll(".alive > img")].map((i) =>
      i.getAttribute("src"),
    );
    expect(pictures).toEqual(
      ["sched", "bills", "pay", "parent", "course", "cert", "devices"].map(
        (name) => `/marketing/v3/${name}.webp`,
      ),
    );
    expect(document.querySelectorAll(".alive .parts")).toHaveLength(0);
  });

  it("have a file for every part they move", () => {
    for (const [name, pieces] of Object.entries(PIECES))
      for (const { part } of pieces)
        if (part !== "hands")
          expect(
            existsSync(`public/marketing/v3/alive/${name}-${part}.webp`),
            `${name}-${part}`,
          ).toBe(true);
  });
});
