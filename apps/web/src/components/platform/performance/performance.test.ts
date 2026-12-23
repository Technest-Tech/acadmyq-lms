import { describe, expect, it } from "vitest";
import { clientRows } from "../clients";
import { client, company, due, dues, expense, lead, member, payment, whatsappModule } from "../testing";
import { funnel, inPounds, isForeign, margins, monthOfServices, paymentsIn, renewals, scaleTop, stepsOf, sumSteps, type Books } from "./performance";

// What «أداء الشركة» says the month was worth: nothing counted twice, nothing made up.

const withAccount = (id: string, over = {}) => client(id, { account: { id: `acc-${id}` } as never, ...over });
const quran = withAccount("q", { modules: [whatsappModule()] });
const courses = withAccount("c", { client_type: "LMS" });
const clients = [quran, courses];
const fx = { home: "EGP", toHome: { USD: 50.2 } };
const books = (over: Partial<Books> = {}): Books => ({
  payments: [
    payment("acc-q", "2026-12-05", 90_000),
    payment("acc-q", "2026-12-06", 30_000, { service: "WHATSAPP_SERVICE" }),
    payment("acc-c", "2026-12-07", 200_000, { service: "COURSE_SITE" }),
    payment("acc-gone", "2026-12-08", 50_000, { service: "CUSTOM_WORK" as never }),
    payment("acc-q", "2026-11-28", 70_000),
  ],
  clients,
  desk: company({
    team_mode: true,
    members: [member("m")],
    expenses: [expense("shared", 10_000), expense("ad", 20_000, { scope: "courses", category: "MARKETING" }), expense("old", 99_000, { spent_on: "2026-11-01" })],
    client_costs: [{ client_id: "q", monthly_minor: 15_000 }],
  }),
  fx: null,
  ...over,
});

describe("the month by service", () => {
  const { total, lines, unknown, left } = monthOfServices(books(), "all", "2026-12");
  const net = Object.fromEntries(lines.map((row) => [row.key, row.net]));

  it("puts each payment, cost and expense on one line", () => {
    expect(net).toEqual({
      quran: 90_000 - 15_000,
      centre: 0,
      courses: 200_000 - 20_000,
      whatsapp: 30_000,
      other: 50_000,
      shared: -(10_000 + 700_000),
    });
    expect(lines.map((row) => row.accounts)).toEqual([1, 0, 1, 1, null, null]);
  });

  it("adds up to the total over it", () => {
    expect(total).toMatchObject({ income: 370_000, direct: 15_000, spent: 730_000, net: 370_000 - 15_000 - 730_000 });
    expect(lines.reduce((sum, row) => sum + row.net, 0)).toBe(total.net);
  });

  it("says how many clients have no cost written down, and has no line for what is not there", () => {
    expect(unknown).toBe(1);
    expect(left).toEqual([]);
    const plain = monthOfServices(books({ payments: [] }), "all", "2026-12");
    expect(plain.lines.map((row) => row.key)).toEqual(["quran", "centre", "courses", "whatsapp", "shared"]);
  });

  it("leaves the company's own costs out of one service", () => {
    const one = monthOfServices(books(), "whatsapp", "2026-12");
    expect(one.lines).toEqual([one.total]);
    expect(one.total).toMatchObject({ key: "whatsapp", accounts: 1, income: 30_000, direct: 0, spent: 0, net: 30_000 });
    expect(one.unknown).toBe(0);
  });
});

describe("money from abroad", () => {
  it("is counted at today's rate, to the pound", () => {
    expect(inPounds([{ currency: "USD", minor: 1_050 }, { currency: "EGP", minor: 150 }], fx)).toEqual({ minor: 52_700 + 150, left: [] });
    expect(isForeign([{ currency: "EGP" }])).toBe(false);
  });

  it("is named, not guessed, when nobody knows the rate", () => {
    const abroad = books({ payments: [payment("acc-q", "2026-12-05", 1_000, { currency: "USD" }), payment("acc-q", "2026-12-05", 5_000)] });
    const { total, left } = monthOfServices(abroad, "all", "2026-12");
    expect(total.income).toBe(5_000);
    expect(left).toEqual([{ currency: "USD", minor: 1_000 }]);
  });
});

describe("the margin of each client", () => {
  const rows = clientRows([...clients, withAccount("z")], null, []);
  const all = { ...books(), clients: [...clients, withAccount("z")], desk: company({ client_costs: [{ client_id: "q", monthly_minor: 15_000 }, { client_id: "z", monthly_minor: 4_000 }] }) };

  it("starts from the lowest, and keeps a cost nobody wrote down apart from nothing", () => {
    const table = margins(rows, all, "all", "2026-12", false);
    expect(table.map((m) => [m.row.client.id, m.income, m.cost, m.net])).toEqual([
      ["z", 0, 4_000, -4_000],
      ["q", 120_000, 15_000, 105_000],
      ["c", 200_000, null, null],
    ]);
    expect(margins(rows, all, "all", "2026-12", true).map((m) => m.row.client.id)).toEqual(["q", "z", "c"]);
  });

  it("does not charge a client's cost to a service it only added", () => {
    const [wa] = margins(rows, all, "whatsapp", "2026-12", false);
    expect(wa).toMatchObject({ income: 30_000, cost: "elsewhere", net: 30_000 });
  });
});

describe("the chart", () => {
  it("has the design's points, and the same stretch before them", () => {
    const { now, before } = stepsOf("30", "2026-12-22");
    expect(now).toHaveLength(10);
    expect(now[0]).toEqual({ from: "2026-11-23", to: "2026-11-25" });
    expect(now[9]).toEqual({ from: "2026-12-20", to: "2026-12-22" });
    expect(before[9]).toEqual({ from: "2026-11-20", to: "2026-11-22" });
    expect([stepsOf("7", "2026-12-22").now.length, stepsOf("90", "2026-12-22").now.length]).toEqual([7, 9]);
  });

  it("reads six whole months, over a year's end too", () => {
    const { now, before } = stepsOf("months", "2027-02-10");
    expect(now.map((step) => step.from.slice(0, 7))).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(now[5]).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(before[5]).toEqual({ from: "2026-08-01", to: "2026-08-31" });
  });

  it("adds a day to one point only", () => {
    const { now } = stepsOf("30", "2026-12-22");
    const sums = sumSteps(now, [payment("a", "2026-12-19", 5), payment("a", "2026-12-20", 7), payment("a", "2026-11-22", 9)], null);
    expect([sums[8], sums[9], sums.reduce((a, b) => a + b)]).toEqual([5, 7, 12]);
  });

  it("is drawn on a round scale that holds its highest point", () => {
    expect([0, 1_500_000, 1_600_000, 1_600_001, 780_000].map(scaleTop)).toEqual([100_000, 1_600_000, 1_600_000, 2_000_000, 800_000]);
  });
});

it("counts the renewals of the next 30 days, and nothing that is already late or paid once", () => {
  const book = dues({
    late: [due("q")],
    week: [due("q", { id: "w", days_late: -3 }), due("q", { id: "part", kind: "ONE_TIME", days_late: -2 })],
    month: [due("c", { id: "m", days_late: -20, remaining_minor: 40_000 })],
  });
  expect(renewals(book, clients, "all")).toEqual([{ currency: "EGP", minor: 140_000 }]);
  expect(renewals(book, clients, "courses")).toEqual([{ currency: "EGP", minor: 40_000 }]);
  expect(renewals(null, clients, "all")).toEqual([]);
});

it("reads the leads by stage, and no share where there are none", () => {
  const leads = [lead("1", { kind: "QURAN", stage: "WON" }), lead("2", { kind: "QURAN", stage: "LOST" }), lead("3", { kind: "COURSES", stage: "NEW" })];
  expect(funnel(leads, "all")).toEqual({ stages: { WON: 1, LOST: 1, NEW: 1 }, total: 3, won: 33 });
  expect(funnel(leads, "quran").won).toBe(50);
  expect(funnel([], "all").won).toBeNull();
});

it("follows the scope with each payment", () => {
  expect(paymentsIn(books().payments, clients, "whatsapp").map((p) => p.amount_minor)).toEqual([30_000]);
  expect(paymentsIn(books().payments, clients, "all")).toHaveLength(5);
});
