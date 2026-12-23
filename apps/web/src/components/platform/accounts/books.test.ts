import { describe, expect, it } from "vitest";
import { client, due, dues, line, payer, payment, proof, whatsappModule } from "../testing";
import { contractRows, dueRows, externalRows, payersIn, paymentRows, proofRows, runRate, worthOf } from "./books";

// The rules behind «الحسابات»: what counts under which scope, and what each table lists first.

const everything = { scope: "all", product: null, search: "" } as const;
const quran = client("q", { modules: [whatsappModule()] });
const courses = client("c", { client_type: "LMS" });
const clients = [quran, courses];

describe("what is owed", () => {
  const owed = dues({
    late: [due("q"), due("q", { id: "q-old", days_late: 40, remaining_minor: 50_000 }), due("q", { id: "q-wa", service: "WHATSAPP_SERVICE", remaining_minor: 20_000 })],
    week: [due("c", { service: "COURSE_SITE", days_late: -3 })],
    month: [due(null, { id: "out", client_id: "acc-out", client_name: "Out", days_late: -20 })],
    proofs: [proof("c")],
  });
  const rows = (over: Partial<Parameters<typeof dueRows>[2]> = {}) => dueRows(owed, clients, { ...everything, time: null, ...over });

  it("is one row per client, whoever is latest first, and a client off the platform is one of them", () => {
    expect(rows().map((row) => [row.name, row.daysLate, row.dues.length])).toEqual([["Client q", 40, 3], ["Client c", -3, 1], ["Out", -20, 1]]);
    expect(rows().find((row) => row.name === "Client c")?.proof?.id).toBe("proof-c");
  });

  it("counts a line where it belongs, and still knows the whole account", () => {
    const [wa] = rows({ scope: "whatsapp" });
    expect(wa?.dues.map((d) => d.id)).toEqual(["q-wa"]);
    expect(wa?.all).toHaveLength(3);
    expect(rows({ scope: "quran" }).map((row) => row.dues.length)).toEqual([2]);
    expect(rows({ product: "courses" }).map((row) => row.name)).toEqual(["Client c"]);
  });

  it("narrows to a time and to a name", () => {
    expect(rows({ time: "late" }).map((row) => row.name)).toEqual(["Client q"]);
    expect(rows({ time: "month" }).map((row) => row.name)).toEqual(["Out"]);
    expect(rows({ search: "client C" }).map((row) => row.name)).toEqual(["Client c"]);
  });
});

it("lists the proof that waited longest first, under its own client's scope", () => {
  const waiting = dues({ proofs: [proof("q"), proof("c", { created_at: "2026-12-20T07:00:00+00:00" })] });
  expect(proofRows(waiting, clients, everything).map((row) => row.name)).toEqual(["Client c", "Client q"]);
  expect(proofRows(waiting, clients, { ...everything, scope: "quran" }).map((row) => row.name)).toEqual(["Client q"]);
});

describe("what was agreed", () => {
  const accounts = [payer("aq", "q"), payer("ac", "c"), payer("out", null, { received: { EGP: 40_000 }, outstanding: { EGP: 60_000 } })];
  const deals = [
    line("1", "aq", 90_000),
    line("2", "aq", 30_000, { service: "WHATSAPP_SERVICE" }),
    line("3", "ac", 1_200_000, { service: "COURSE_SITE", billing_interval: "YEARLY" }),
    line("4", "aq", 70_000, { ends_on: "2026-12-31" }),
    line("5", "out", 100_000, { kind: "ONE_TIME", billing_interval: null, installments_count: 4, installments_paid: 2 }),
    line("6", "out", 500_000, { kind: "ONE_TIME", billing_interval: null, status: "CANCELLED", installments_count: 9 }),
  ];

  it("keeps what is paid once apart from what is paid every cycle, and leaves out a line that only winds down", () => {
    expect(worthOf(deals.slice(0, 2).concat(deals[3]!, deals[4]!), undefined)).toEqual({
      once: [{ currency: "EGP", minor: 100_000 }],
      cycles: [{ interval: "MONTHLY", money: [{ currency: "EGP", minor: 120_000 }] }],
    });
  });

  it("brings every running line to a month, by scope, and a suspended client to nothing", () => {
    const rate = (scope: Parameters<typeof runRate>[3], list = clients) => runRate(deals, accounts, list, scope)[0]?.minor ?? 0;
    expect(rate("all")).toBe(220_000);
    expect(rate("whatsapp")).toBe(30_000);
    expect(rate("courses")).toBe(100_000);
    expect(rate("all", [{ ...quran, status: "SUSPENDED" } as typeof quran, courses])).toBe(100_000);
  });

  it("puts who has no agreement first, then trials by their last day, then the contracts", () => {
    const list = [...clients, client("bare"), client("soon"), client("later")];
    const book = dues({
      unagreed: [{ academy_id: "bare", name: "Client bare", client_type: "MANAGEMENT", suggested_minor: 99_900, currency: "EGP", interval: "MONTHLY" }],
      trials: [
        { academy_id: "later", name: "Client later", days: 6 },
        { academy_id: "soon", name: "Client soon", days: 1 },
        // It pays already: a trial of one more service does not make it a client without a contract.
        { academy_id: "q", name: "Client q", days: 2 },
      ],
    } as never);
    const rows = contractRows(accounts, deals, book, list, everything);
    expect(rows.map((row) => [row.name, row.state])).toEqual([["Client bare", "unagreed"], ["Client soon", "trial"], ["Client later", "trial"], ["Client c", "agreed"], ["Client q", "agreed"]]);
    expect(rows[0]?.suggested?.money.minor).toBe(99_900);
    expect(contractRows(accounts, deals, book, list, { ...everything, scope: "whatsapp" }).map((row) => row.services)).toEqual([["WHATSAPP_SERVICE"]]);
  });

  it("lists the contracts off the platform with what came in, what is left and the instalments paid", () => {
    const [row, ...rest] = externalRows(accounts, deals);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ received: [{ currency: "EGP", minor: 40_000 }], left: [{ currency: "EGP", minor: 60_000 }], installments: { paid: 2, count: 4 } });
    expect(row?.worth.once).toEqual([{ currency: "EGP", minor: 100_000 }]);
  });

  it("offers a payment to every account of the scope", () => {
    expect(payersIn(accounts, clients, "all")).toHaveLength(3);
    expect(payersIn(accounts, clients, "courses").map((account) => account.id)).toEqual(["ac"]);
  });
});

it("finds a payment by its client, its month and the words on it", () => {
  const list = [client("q", { account: { id: "aq" } as never })];
  const came = [
    payment("aq", "2026-12-02", 100, { month: "2026-12", client_name: "Client q" }),
    payment("out", "2026-11-02", 200, { month: "2026-11", client_name: "Out", reference: "TRX-9" }),
  ];
  const find = (over: Partial<Parameters<typeof paymentRows>[2]>) =>
    paymentRows(came, list, { ...everything, month: null, words: (row) => [row.reference ?? ""], ...over }).map((row) => row.amount_minor);
  expect(find({})).toEqual([100, 200]);
  expect(find({ month: "2026-11" })).toEqual([200]);
  expect(find({ search: "trx-9" })).toEqual([200]);
  expect(find({ scope: "quran" })).toEqual([100]);
});
