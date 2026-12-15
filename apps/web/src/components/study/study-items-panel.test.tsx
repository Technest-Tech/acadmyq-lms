import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enMessages from "../../../messages/en.json";
import { StudyItemsPanel } from "./study-items-panel";

vi.mock("@/lib/study-api", () => ({
  listStudyItems: vi.fn(),
  createStudyItem: vi.fn(),
  setStudyStatus: vi.fn(),
  deleteStudyItem: vi.fn(),
}));

import * as study from "@/lib/study-api";
import type { StudyItem, StudyTarget } from "@/lib/study-api";

function item(overrides: Partial<StudyItem>): StudyItem {
  return {
    id: "h1",
    kind: "HOMEWORK",
    title: "Memorise Al-Mulk 1–10",
    body: null,
    due_on: "2026-06-20",
    link_url: null,
    file: null,
    status: "ASSIGNED",
    status_at: null,
    created_at: "2026-06-15T10:00:00Z",
    teacher_name: "Miss Mona",
    group_id: null,
    group_name: null,
    ...overrides,
  };
}

function renderPanel(target: StudyTarget = { studentId: "s1" }) {
  render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <StudyItemsPanel target={target} />
    </NextIntlClientProvider>,
  );
}

describe("StudyItemsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(study.listStudyItems).mockResolvedValue({ items: [], can_write: true });
  });

  it("adds a homework with its due day and shows it at the top", async () => {
    vi.mocked(study.createStudyItem).mockResolvedValue(item({}));
    renderPanel();

    await userEvent.click(await screen.findByTestId("study-add-homework"));
    await userEvent.type(screen.getByTestId("study-title"), "Memorise Al-Mulk 1–10");
    await userEvent.type(screen.getByTestId("study-due"), "2026-06-20");
    await userEvent.click(screen.getByTestId("study-save"));

    await waitFor(() =>
      expect(study.createStudyItem).toHaveBeenCalledWith(
        { studentId: "s1" },
        expect.objectContaining({ kind: "HOMEWORK", title: "Memorise Al-Mulk 1–10", due_on: "2026-06-20" }),
      ),
    );
    expect(await screen.findByTestId("study-item")).toHaveTextContent("Memorise Al-Mulk 1–10");
    expect(screen.queryByTestId("study-form")).toBeNull();
  });

  it("refuses a material with neither a file nor a link, then takes one with a file", async () => {
    vi.mocked(study.createStudyItem).mockResolvedValue(
      item({ id: "m1", kind: "MATERIAL", title: "Rules sheet", due_on: null, file: { name: "rules.pdf", size: 1000, mime: "application/pdf", url: "https://files.test/rules.pdf" } }),
    );
    renderPanel();

    await userEvent.click(await screen.findByTestId("study-add-material"));
    // A material has no due day to set.
    expect(screen.queryByTestId("study-due")).toBeNull();
    await userEvent.type(screen.getByTestId("study-title"), "Rules sheet");
    await userEvent.click(screen.getByTestId("study-save"));
    expect(screen.getByTestId("study-form-error")).toHaveTextContent("Attach a file or paste a link.");
    expect(study.createStudyItem).not.toHaveBeenCalled();

    const file = new File(["%PDF"], "rules.pdf", { type: "application/pdf" });
    await userEvent.upload(screen.getByTestId("study-file-input"), file);
    await userEvent.click(screen.getByTestId("study-save"));

    await waitFor(() => expect(study.createStudyItem).toHaveBeenCalledWith({ studentId: "s1" }, expect.objectContaining({ kind: "MATERIAL", file })));
    expect(await screen.findByTestId("study-file")).toHaveAttribute("href", "https://files.test/rules.pdf");
  });

  it("records how a homework went, and leaves a group's homework without a result", async () => {
    vi.mocked(study.listStudyItems).mockResolvedValue({
      items: [item({}), item({ id: "h2", title: "Group worksheet", group_id: "g1", group_name: "Tajweed Juniors" })],
      can_write: true,
    });
    vi.mocked(study.setStudyStatus).mockResolvedValue(item({ status: "DONE", status_at: "2026-06-18T10:00:00Z" }));
    renderPanel();

    const rows = await screen.findAllByTestId("study-item");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("Group Tajweed Juniors");
    expect(within(rows[1]!).queryByTestId("study-status")).toBeNull();

    await userEvent.selectOptions(within(rows[0]!).getByTestId("study-status"), "DONE");
    expect(study.setStudyStatus).toHaveBeenCalledWith("h1", "DONE");
    await waitFor(() => expect(within(rows[0]!).getByTestId("study-status")).toHaveValue("DONE"));
  });

  it("deletes only after a second yes", async () => {
    vi.mocked(study.listStudyItems).mockResolvedValue({ items: [item({})], can_write: true });
    vi.mocked(study.deleteStudyItem).mockResolvedValue({ deleted: true });
    renderPanel();

    await userEvent.click(await screen.findByTestId("study-delete"));
    expect(study.deleteStudyItem).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("study-delete-yes"));

    expect(study.deleteStudyItem).toHaveBeenCalledWith("h1");
    await waitFor(() => expect(screen.queryByTestId("study-item")).toBeNull());
  });

  it("is read-only for whoever cannot write, and asks for a group's items by the group", async () => {
    vi.mocked(study.listStudyItems).mockResolvedValue({ items: [item({ status: "PARTIAL" })], can_write: false });
    renderPanel({ groupId: "g1" });

    expect(await screen.findByTestId("study-item")).toHaveTextContent("Partly done");
    expect(study.listStudyItems).toHaveBeenCalledWith({ groupId: "g1" });
    expect(screen.queryByTestId("study-add-homework")).toBeNull();
    expect(screen.queryByTestId("study-delete")).toBeNull();
    expect(screen.queryByTestId("study-status")).toBeNull();
  });
});
