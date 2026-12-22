import { describe, expect, it } from "vitest";
import { SCOPES, SERVICE_SCOPES } from "./scope";
import {
  attention,
  booking,
  client,
  due,
  dues,
  health,
  lead,
  NOW,
  payment,
  proof,
  sources,
  ticket,
  trouble,
  usage,
  whatsappModule,
} from "./testing";
import { buildWork, clientsIn, collected, deptsOf, duesIn, filterWork, renewingThisWeek, type WorkSources } from "./work";

const quran = client("q", { modules: [whatsappModule()] });
const centre = client("c", { profile: "CENTRE" });
const courses = client("l", { client_type: "LMS" });
const whatsapp = client("w", { client_type: "WHATSAPP" });
const clients = [quran, centre, courses, whatsapp];

const kinds = (from: Partial<WorkSources>, scope: (typeof SCOPES)[number] = "all") =>
  buildWork(sources({ clients, ...from }), scope, NOW).map((item) => item.kind);

describe("the day's work: what is on it", () => {
  it("is empty when nothing is waiting", () => {
    expect(kinds({})).toEqual([]);
  });

  it("puts the most harmful first, and late money after everything that stops a client's day", () => {
    const order = kinds({
      dues: dues({ late: [due("c", { days_late: 90 })], proofs: [proof("q")] }),
      leads: [lead("1")],
      tickets: [ticket("urgent", "c", { priority: "URGENT" }), ticket("calm", "c")],
      attention: attention(
        trouble("c", "overdue_lessons", "CRIT", { count: 400 }),
        trouble("q", "whatsapp_disconnected", "CRIT"),
        trouble("l", "inactive", "WARN", { days: 30 }),
      ),
      health: health({ code: "gateway_down", severity: "CRIT" }),
    });

    expect(order).toEqual(["system", "whatsapp_disconnected", "ticket", "dues_late", "overdue_lessons", "ticket", "proof", "lead", "inactive"]);
  });

  it("puts the worse of two alike first: the longest late, the trial that ends soonest", () => {
    const late = buildWork(sources({ clients, dues: dues({ late: [due("q", { days_late: 3 }), due("c", { days_late: 40 })] }) }), "all", NOW);
    expect(late.map((item) => item.clientId)).toEqual(["c", "q"]);

    const trials = buildWork(
      sources({ clients, attention: attention(trouble("q", "trial_ending", "WARN", { days: 5 }), trouble("c", "trial_ending", "WARN", { days: 1 })) }),
      "all",
      NOW,
    );
    expect(trials.map((item) => item.clientId)).toEqual(["c", "q"]);
  });

  it("does not chase a client whose transfer is waiting to be looked at", () => {
    const from = { dues: dues({ late: [due("q"), due("c")], proofs: [proof("q")] }) };
    const work = buildWork(sources({ clients, ...from }), "all", NOW);

    expect(work.filter((item) => item.kind === "dues_late").map((item) => item.clientId)).toEqual(["c"]);
    expect(work.filter((item) => item.kind === "proof").map((item) => item.clientId)).toEqual(["q"]);
  });

  it("says a client's late dues once, with everything it owes in the row", () => {
    const [item, ...rest] = buildWork(
      sources({ clients, dues: dues({ late: [due("q", { id: "1", days_late: 5 }), due("q", { id: "2", days_late: 35, remaining_minor: 25_000 })] }) }),
      "all",
      NOW,
    );

    expect(rest).toEqual([]);
    expect(item?.count).toBe(35);
    expect(item?.money).toEqual([{ currency: "EGP", minor: 125_000 }]);
  });

  it("reminds of a renewal only when it is a day or two away", () => {
    const week = [due("q", { days_late: -1 }), due("c", { days_late: -6 })];
    const work = buildWork(sources({ clients, dues: dues({ week }) }), "all", NOW);

    expect(work.map((item) => [item.kind, item.clientId])).toEqual([["renewal", "q"]]);
    expect(renewingThisWeek(dues({ week }), clients, "all")).toBe(2);
  });

  it("leaves out a request that is waiting for the client, until the client writes again", () => {
    expect(kinds({ tickets: [ticket("1", "q", { status: "WAITING" })] })).toEqual([]);
    expect(kinds({ tickets: [ticket("1", "q", { status: "WAITING", unread: true })] })).toEqual(["ticket"]);
  });

  it("keeps to today's demos, by Cairo's day", () => {
    // 22:30 UTC on the 22nd is already the 23rd in Cairo, and 22:30 on the 21st is the 22nd.
    const bookings = [booking("late", "2026-12-22T22:30:00Z"), booking("today", "2026-12-21T22:30:00Z"), booking("old", "2026-12-20T10:00:00Z")];
    expect(buildWork(sources({ bookings }), "all", NOW).map((item) => item.id)).toEqual(["booking:today"]);
  });
});

describe("the day's work: the scope", () => {
  const all: Partial<WorkSources> = {
    attention: attention(
      trouble("q", "whatsapp_disconnected", "CRIT"),
      trouble("c", "trial_ended", "CRIT", { days: 3 }),
      trouble("l", "storage_near", "WARN", { percent: 91 }),
      trouble("w", "whatsapp_failing", "CRIT", { failed: 9 }),
    ),
    dues: dues({ late: [due("q"), due("q", { id: "wa", service: "WHATSAPP_SERVICE", remaining_minor: 30_000 }), due(null, { service: "OTHER" as never })] }),
    lms: [usage("l", 2)],
    leads: [lead("n", { kind: "NURSERY" }), lead("x", { kind: "UNKNOWN" })],
    health: health({ code: "gateway_down", severity: "CRIT" }, { code: "queue_stuck", severity: "CRIT" }),
  };

  it("shows each service its own work, and everything to the whole company", () => {
    expect(kinds(all, "quran").sort()).toEqual(["dues_late", "whatsapp_disconnected"]);
    expect(kinds(all, "centre").sort()).toEqual(["lead", "trial_ended"]);
    expect(kinds(all, "courses").sort()).toEqual(["media_failed", "storage_near"]);
    // An academy's own disconnected number is WhatsApp's business too, and so is the gateway.
    expect(kinds(all, "whatsapp").sort()).toEqual(["dues_late", "system", "whatsapp_disconnected", "whatsapp_failing"]);
    expect(kinds(all)).toHaveLength(11);
  });

  it("counts every line of money in one service at most, so the services never pass the total", () => {
    const rows = all.dues!.late;
    const split = SERVICE_SCOPES.flatMap((scope) => duesIn(rows, clients, scope).map((d) => d.id));

    expect(new Set(split).size).toBe(split.length);
    expect(split.length).toBeLessThanOrEqual(duesIn(rows, clients, "all").length);
    expect(duesIn(rows, clients, "whatsapp").map((d) => d.id)).toEqual(["wa"]);
  });

  it("does not count a client's own work under WhatsApp once the service is off", () => {
    const off = [client("q", { modules: [whatsappModule("INACTIVE")] })];
    expect(buildWork(sources({ clients: off, attention: all.attention }), "whatsapp", NOW)).toEqual([]);
  });
});

describe("the day's work: the filters", () => {
  const work = buildWork(
    sources({
      clients,
      dues: dues({ late: [due("q")], proofs: [proof("c")] }),
      attention: attention(trouble("q", "whatsapp_disconnected", "CRIT")),
      tickets: [ticket("1", "l")],
    }),
    "all",
    NOW,
  );

  it("works by department and urgency together", () => {
    expect(filterWork(work, { urgentOnly: false, dept: null })).toHaveLength(4);
    expect(filterWork(work, { urgentOnly: true, dept: null }).map((i) => i.kind)).toEqual(["whatsapp_disconnected", "dues_late"]);
    expect(filterWork(work, { urgentOnly: false, dept: "accounts" }).map((i) => i.kind)).toEqual(["dues_late", "proof"]);
    expect(filterWork(work, { urgentOnly: true, dept: "accounts" }).map((i) => i.kind)).toEqual(["dues_late"]);
    expect(filterWork(work, { urgentOnly: true, dept: "support" })).toEqual([]);
  });

  it("offers the departments that have work, and keeps the chosen one when it empties", () => {
    expect(deptsOf(work, null)).toEqual(["products", "support", "accounts"]);
    expect(deptsOf(work, "sales")).toEqual(["products", "support", "accounts", "sales"]);
  });

  it("counts clients, not rows", () => {
    expect(clientsIn(work)).toBe(3);
  });
});

describe("the month's money", () => {
  const book = [client("q", { account: { id: "acc-q" } as never }), client("l", { client_type: "LMS", account: { id: "acc-l" } as never })];
  const rows = [
    payment("acc-q", "2026-12-01", 50_000),
    payment("acc-l", "2026-12-20", 20_000),
    payment("acc-l", "2026-12-20", 5_000, { currency: "USD" }),
    payment("acc-q", "2026-11-30", 900_000),
  ];

  it("sums this month only, each currency apart, day by day in the main one", () => {
    const { sums, days } = collected(rows, book, "all", "2026-12-22");
    expect(sums).toEqual([
      { currency: "EGP", minor: 70_000 },
      { currency: "USD", minor: 5_000 },
    ]);
    expect(days).toHaveLength(22);
    expect(days[0]).toBe(50_000);
    expect(days[19]).toBe(20_000);
  });

  it("follows the scope", () => {
    expect(collected(rows, book, "quran", "2026-12-22").sums).toEqual([{ currency: "EGP", minor: 50_000 }]);
    expect(collected(rows, book, "centre", "2026-12-22").sums).toEqual([]);
  });
});
