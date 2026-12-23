import { describe, expect, it } from "vitest";
import { client, ticket } from "../testing";
import { inState, isOpen, ticketsOf } from "./tickets";

const clients = [client("quran"), client("courses", { client_type: "LMS" })];
const list = [
  ticket("a", "quran", { number: 1, title: "Zoom link", lastActivityAt: "2026-12-20T09:00:00Z" }),
  ticket("b", "courses", { number: 2, kind: "CHANGE", status: "DONE", lastActivityAt: "2026-12-22T09:00:00Z" }),
  ticket("c", "gone", { number: 3, unread: true, lastActivityAt: "2026-12-21T09:00:00Z" }),
];
const keys = (options: Partial<Parameters<typeof ticketsOf>[2]>) => ticketsOf(list, clients, { scope: "all", kind: null, search: "", ...options }).map((row) => row.id);

describe("the support tickets of a scope", () => {
  it("puts the last to move first, and keeps a client that is gone in the whole company", () => {
    expect(keys({})).toEqual(["b", "c", "a"]);
  });

  it("follows the scope by the client, never by a guess", () => {
    expect(keys({ scope: "courses" })).toEqual(["b"]);
    expect(keys({ scope: "quran" })).toEqual(["a"]);
  });

  it("finds by subject, client or number, inside one kind", () => {
    expect(keys({ search: "zoom" })).toEqual(["a"]);
    expect(keys({ search: "#3" })).toEqual(["c"]);
    expect(keys({ kind: "CHANGE" })).toEqual(["b"]);
    expect(keys({ kind: "CHANGE", search: "zoom" })).toEqual([]);
  });

  it("knows what is still open and what waits for our reply", () => {
    expect(list.map(isOpen)).toEqual([true, false, true]);
    expect(list.filter((row) => inState(row, "unread")).map((row) => row.id)).toEqual(["c"]);
    expect(list.filter((row) => inState(row, "DONE")).map((row) => row.id)).toEqual(["b"]);
    expect(list.filter((row) => inState(row, null))).toHaveLength(3);
  });
});
