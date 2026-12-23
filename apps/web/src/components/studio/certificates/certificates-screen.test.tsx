import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import type { CertificatePage, CertificateRow, PrintableCertificate } from "@/lib/studio-api";
import en from "../../../../messages/en.json";
import { filled, renderInStudio } from "../testing-ui";
import { StudioCertificatesScreen } from "./certificates-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/lms/certificates" }));
vi.mock("@/lib/inline-image", () => ({ inlineImage: vi.fn(async (url: string | null) => url && `data:${url}`) }));
vi.mock("@/lib/export-excel", () => ({ exportRowsToExcel: vi.fn() }));
vi.mock("@/components/certificates/export", async (importActual) => ({
  ...(await importActual<typeof import("@/components/certificates/export")>()),
  settleForCapture: vi.fn(),
  captureCertificate: vi.fn(),
  createCertificatePdf: vi.fn(),
  saveBlob: vi.fn(),
}));
vi.mock("@/lib/studio-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/studio-api")>()),
  listCertificates: vi.fn(),
  listAllCertificates: vi.fn(),
  printCertificates: vi.fn(),
  listCertificateCandidates: vi.fn(),
  issueCertificate: vi.fn(),
  renameCertificate: vi.fn(),
  revokeCertificate: vi.fn(),
  restoreCertificate: vi.fn(),
}));

import * as file from "@/components/certificates/export";
import * as excel from "@/lib/export-excel";
import * as api from "@/lib/studio-api";

const T = en.studio.certificates.register;

const row = (n: number, patch: Partial<CertificateRow> = {}): CertificateRow => ({
  id: `cert-${n}`,
  learner_id: `l${n}`,
  learner_email: `learner${n}@example.com`,
  learner_name: `Learner ${n}`,
  course_id: "c1",
  course_title: "Physics",
  serial: `C-TEST-TEST-000${n}`,
  issued_on: "2026-12-20",
  status: "VALID",
  revoked_on: null,
  revoked_reason: null,
  verify_url: `https://karim.test/verify/C-TEST-TEST-000${n}`,
  ...patch,
});
const REVOKED = row(3, { status: "REVOKED", revoked_on: "2026-12-22", revoked_reason: "Shared the account" });

const page = (rows: CertificateRow[], patch: Partial<CertificatePage> = {}): CertificatePage => {
  const revoked = rows.filter((r) => r.status === "REVOKED").length;
  return {
    certificates: rows,
    total: rows.length,
    limit: 50,
    counts: { all: rows.length, valid: rows.length - revoked, revoked },
    courses: [
      { id: "c1", title: "Physics", open: true },
      { id: "c2", title: "Chemistry", open: true },
      { id: "c3", title: "Gone", open: false },
    ],
    ...patch,
  };
};

const BLANK: PrintableCertificate["content"] = {
  academyNameEn: "",
  academyNameAr: "",
  titleEn: "",
  titleAr: "",
  presentationEn: "",
  presentationAr: "",
  bodyEn: "",
  bodyAr: "",
  signatoryNameEn: "",
  signatoryNameAr: "",
  signatoryTitleEn: "",
  signatoryTitleAr: "",
  accentColor: "",
  showLogo: false,
};

const printable = ({ id, serial, learner_name, course_title, issued_on, verify_url }: CertificateRow): PrintableCertificate => ({
  id,
  serial,
  learner_name,
  course_title,
  issued_on,
  verify_url,
  design: 6,
  logo_url: null,
  signature_urls: ["https://cdn.test/sign.png", null],
  content: {
    ...BLANK,
    titleAr: "شهادة إتمام",
    titleEn: "Certificate of Completion",
  },
});

const ROWS = [row(1), row(2), REVOKED];
const setup = () => userEvent.setup();
const show = (options?: Parameters<typeof renderInStudio>[1]) => renderInStudio(<StudioCertificatesScreen />, options);
const table = async () => within(await screen.findByTestId("certificates-table"));
const named = (n: number) => filled(T.openOne, { name: `Learner ${n}`, course: "Physics" });
const pick = (n: number) => filled(T.pick, { name: `Learner ${n}`, course: "Physics" });
const openRow = async (user: ReturnType<typeof setup>, n: number) => {
  await user.click((await table()).getByRole("button", { name: named(n) }));
  return within(await screen.findByRole("dialog"));
};
const pages = { addPage: vi.fn(), addImage: vi.fn(), output: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.listCertificates).mockResolvedValue(page(ROWS));
  vi.mocked(api.listAllCertificates).mockResolvedValue(page(ROWS));
  vi.mocked(api.printCertificates).mockImplementation(async (ids) => ({
    certificates: ids.map((id) => printable(ROWS.find((r) => r.id === id)!)),
  }));
  vi.mocked(api.listCertificateCandidates).mockResolvedValue({
    learners: [
      { id: "l8", full_name: "Omar Nabil", email: "omar@example.com", lessons_done: 1, lessons_total: 4 },
      { id: "l9", full_name: "Mona Adel", email: "mona@example.com", lessons_done: 4, lessons_total: 4 },
    ],
  });
  vi.mocked(file.createCertificatePdf).mockResolvedValue(pages as never);
  vi.mocked(file.captureCertificate).mockResolvedValue({ toDataURL: () => "data:image/png;base64,AA==" } as never);
  vi.mocked(file.settleForCapture).mockResolvedValue(undefined);
  pages.output.mockReturnValue(new Blob(["pdf"]));
});

describe("the list", () => {
  it("shows who holds which certificate, its number, its day and its state", async () => {
    show();
    const list = await table();
    const first = within(list.getByRole("button", { name: named(1) }).closest("tr")!);
    expect(first.getByText("learner1@example.com")).toBeInTheDocument();
    expect(first.getByText("C-TEST-TEST-0001")).toBeInTheDocument();
    expect(first.getByText("December 20, 2026")).toBeInTheDocument();
    expect(first.getByText(T.status.VALID)).toBeInTheDocument();
    expect(within(list.getByRole("button", { name: named(3) }).closest("tr")!).getByText(T.status.REVOKED)).toBeInTheDocument();
    // The tabs say what each would show.
    expect(screen.getByRole("button", { name: `${T.status.REVOKED} 1` })).toBeInTheDocument();
  });

  it("asks the server for a search, a course and a state", async () => {
    const user = setup();
    show();
    await table();
    await user.type(screen.getByRole("searchbox", { name: T.search }), "sara");
    await waitFor(() => expect(api.listCertificates).toHaveBeenLastCalledWith({ search: "sara", course_id: "", status: undefined }));
    await user.selectOptions(screen.getByLabelText(T.column.course), "c2");
    await user.click(screen.getByRole("button", { name: `${T.status.REVOKED} 1` }));
    await waitFor(() => expect(api.listCertificates).toHaveBeenLastCalledWith({ search: "sara", course_id: "c2", status: "REVOKED" }));

    // Nothing there: the way out is all of it.
    vi.mocked(api.listCertificates).mockResolvedValue(page([], { counts: { all: 0, valid: 0, revoked: 0 } }));
    await user.type(screen.getByRole("searchbox", { name: T.search }), "x");
    await user.click(await screen.findByRole("button", { name: en.studio.tools.showAll }));
    await waitFor(() => expect(api.listCertificates).toHaveBeenLastCalledWith({ search: "", course_id: "", status: undefined }));
  });

  it("adds the next ones under the ones shown", async () => {
    const user = setup();
    vi.mocked(api.listCertificates).mockResolvedValueOnce(page([row(1)], { total: 2 })).mockResolvedValueOnce(page([row(2)], { total: 2 }));
    show();
    await user.click(await screen.findByRole("button", { name: T.more }));
    expect(api.listCertificates).toHaveBeenLastCalledWith({ search: "", course_id: "", status: undefined, offset: 1 });
    const list = await table();
    await list.findByRole("button", { name: named(2) });
    expect(list.getByRole("button", { name: named(1) })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: T.more })).toBeNull();
  });

  it("writes everything the filters find to Excel, not the page alone", async () => {
    const user = setup();
    vi.mocked(api.listCertificates).mockResolvedValue(page([row(1)], { total: 3 }));
    show();
    await user.click(await screen.findByTestId("certificates-export"));
    await waitFor(() => expect(excel.exportRowsToExcel).toHaveBeenCalled());
    const sheet = vi.mocked(excel.exportRowsToExcel<CertificateRow>).mock.calls[0]![0];
    expect(sheet.rows).toHaveLength(3);
    const cells = Object.fromEntries(sheet.columns.map((c) => [c.header, c.value(REVOKED)]));
    expect(cells).toMatchObject({
      [T.column.serial]: "C-TEST-TEST-0003",
      [T.column.status]: T.status.REVOKED,
      [T.column.reason]: "Shared the account",
      [T.column.link]: "https://karim.test/verify/C-TEST-TEST-0003",
    });
  });

  it("says when it could not be read, and when there is none yet", async () => {
    const user = setup();
    vi.mocked(api.listCertificates).mockRejectedValueOnce(new Error("down"));
    show();
    await screen.findByTestId("certificates-failed");
    vi.mocked(api.listCertificates).mockResolvedValue(page([]));
    await user.click(screen.getByRole("button", { name: en.studio.overview.sales.retry }));
    expect(await screen.findByText(T.empty)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: T.design })).toHaveAttribute("href", "/lms/certificates/design");
  });
});

describe("one certificate", () => {
  it("is drawn as its learner has it, in either language, and taken as a PDF", async () => {
    const user = setup();
    show();
    const dialog = await openRow(user, 1);
    expect(await dialog.findByText("Certificate of Completion")).toBeInTheDocument();
    expect(dialog.getByText(/Serial: C-TEST-TEST-0001/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: en.studio.certificates.language.ar }));
    expect(dialog.getByText("شهادة إتمام")).toBeInTheDocument();
    expect(dialog.getByText(/الرقم التسلسلي: C-TEST-TEST-0001/)).toBeInTheDocument();

    let inDialog: boolean | undefined;
    vi.mocked(file.captureCertificate).mockImplementation(async (node) => {
      inDialog = node.closest("[role=dialog]") !== null;
      return { toDataURL: () => "data:image/png;base64,AA==" } as never;
    });
    await user.click(dialog.getByTestId("certificate-pdf"));
    await waitFor(() => expect(file.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Learner_1-Physics.pdf"));
    expect(pages.addImage).toHaveBeenCalledTimes(1);
    // Inside the dialog it would take on the dialog's opening motion, and print shrunk.
    expect(inDialog).toBe(false);
  });

  it("has its name put right on the same number", async () => {
    const user = setup();
    vi.mocked(api.renameCertificate).mockResolvedValue({ certificate: row(1, { learner_name: "Sara Hassan" }) });
    show();
    const dialog = await openRow(user, 1);
    await user.click(dialog.getByRole("button", { name: T.rename.open }));
    expect(dialog.getByTestId("certificate-submit")).toBeDisabled();
    const field = dialog.getByLabelText(T.rename.label);
    await user.clear(field);
    await user.type(field, " Sara Hassan ");
    await user.click(dialog.getByTestId("certificate-submit"));
    expect(api.renameCertificate).toHaveBeenCalledWith("cert-1", "Sara Hassan");
    expect(await screen.findByRole("dialog", { name: filled(T.one, { name: "Sara Hassan" }) })).toBeInTheDocument();
    expect(api.listCertificates).toHaveBeenCalledTimes(2);
  });

  it("is taken back only with a reason", async () => {
    const user = setup();
    vi.mocked(api.revokeCertificate).mockResolvedValue({ certificate: { ...row(1), status: "REVOKED" } });
    show();
    const dialog = await openRow(user, 1);
    await user.click(dialog.getByRole("button", { name: T.revoke.open }));
    expect(dialog.getByText(T.revoke.effect)).toBeInTheDocument();
    expect(dialog.getByTestId("certificate-submit")).toBeDisabled();
    await user.type(dialog.getByLabelText(T.revoke.reason), "Shared the account");
    await user.click(dialog.getByTestId("certificate-submit"));
    expect(api.revokeCertificate).toHaveBeenCalledWith("cert-1", "Shared the account");
    expect(await screen.findByTestId("certificates-alert")).toHaveTextContent(filled(T.done.revoked, { name: "Learner 1" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("that was taken back says when and why, is not drawn, and can be given back", async () => {
    const user = setup();
    vi.mocked(api.restoreCertificate).mockResolvedValue({ certificate: row(3) });
    show();
    const dialog = await openRow(user, 3);
    expect(dialog.getByTestId("certificate-revoked")).toHaveTextContent("December 22, 2026");
    expect(dialog.getByTestId("certificate-revoked")).toHaveTextContent("Shared the account");
    expect(dialog.queryByTestId("certificate-pdf")).toBeNull();
    expect(api.printCertificates).not.toHaveBeenCalled();
    await user.click(dialog.getByTestId("certificate-restore"));
    expect(api.restoreCertificate).toHaveBeenCalledWith("cert-3");
    expect(await screen.findByTestId("certificates-alert")).toHaveTextContent(filled(T.done.restored, { name: "Learner 3" }));
  });

  it("keeps what was typed when the server refuses", async () => {
    const user = setup();
    vi.mocked(api.revokeCertificate).mockRejectedValue(new ApiError(500, "x", {}));
    show();
    const dialog = await openRow(user, 1);
    await user.click(dialog.getByRole("button", { name: T.revoke.open }));
    await user.type(dialog.getByLabelText(T.revoke.reason), "By mistake");
    await user.click(dialog.getByTestId("certificate-submit"));
    expect(await dialog.findByText(T.actionFailed)).toBeInTheDocument();
    expect(dialog.getByLabelText(T.revoke.reason)).toHaveValue("By mistake");
  });
});

describe("a PDF of several", () => {
  it("has a page for each one ticked, in the order of the list, and none for a revoked one", async () => {
    const user = setup();
    show();
    const list = await table();
    expect(list.queryByRole("checkbox", { name: pick(3) })).toBeNull();
    await user.click(list.getByRole("checkbox", { name: pick(2) }));
    await user.click(list.getByRole("checkbox", { name: pick(1) }));
    expect(screen.getByTestId("certificates-picked")).toHaveTextContent("2 certificates selected");
    await user.click(screen.getByTestId("certificates-pdf"));

    await waitFor(() => expect(file.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Certificates.pdf"));
    expect(api.printCertificates).toHaveBeenCalledWith(["cert-1", "cert-2"]);
    expect(pages.addImage).toHaveBeenCalledTimes(2);
    expect(pages.addPage).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("certificates-alert")).toHaveTextContent("2 certificates");
    expect(screen.queryByTestId("certificates-picked")).toBeNull();
  });

  it("ticks every one shown at once, and keeps them when the file could not be made", async () => {
    const user = setup();
    vi.mocked(file.captureCertificate).mockRejectedValue(new Error("no canvas"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    show();
    await user.click((await table()).getByRole("checkbox", { name: T.pickAll }));
    await user.click(screen.getByTestId("certificates-pdf"));
    expect(await screen.findByText(T.pdf.failed)).toBeInTheDocument();
    expect(file.saveBlob).not.toHaveBeenCalled();
    expect(screen.getByTestId("certificates-picked")).toHaveTextContent("2 certificates selected");
  });

  it("holds fifty at most", async () => {
    const user = setup();
    const many = Array.from({ length: 52 }, (_, n) => row(n + 100));
    vi.mocked(api.listCertificates).mockResolvedValue(page(many));
    show();
    const list = await table();
    await user.click(list.getByRole("checkbox", { name: T.pickAll }));
    expect(screen.getByTestId("certificates-picked")).toHaveTextContent("50 certificates selected");
    expect(screen.getByText(filled(T.pickedFull, { max: 50 }))).toBeInTheDocument();
    expect(list.getByRole("checkbox", { name: pick(151) })).toBeDisabled();
    expect(list.getByRole("checkbox", { name: pick(100) })).toBeEnabled();
  }, 15_000);
});

describe("a certificate given by hand", () => {
  it("goes to someone of the course who has none, and warns when they have not finished", async () => {
    const user = setup();
    vi.mocked(api.issueCertificate).mockResolvedValue({ certificate: row(8, { learner_name: "Omar Nabil" }) });
    show();
    await user.click(await screen.findByTestId("certificate-issue"));
    const dialog = within(await screen.findByRole("dialog"));
    const course = dialog.getByLabelText(T.column.course);
    // Not for a course that was deleted.
    expect(within(course).queryByText("Gone")).toBeNull();
    await user.selectOptions(course, "c2");
    await waitFor(() => expect(api.listCertificateCandidates).toHaveBeenCalledWith("c2", ""));
    expect(dialog.getByTestId("issue-submit")).toBeDisabled();

    await user.click(await dialog.findByRole("radio", { name: /Mona Adel/ }));
    expect(dialog.queryByTestId("issue-unfinished")).toBeNull();
    await user.click(dialog.getByRole("radio", { name: /Omar Nabil/ }));
    expect(dialog.getByTestId("issue-unfinished")).toHaveTextContent("Omar Nabil");
    await user.click(dialog.getByTestId("issue-submit"));
    expect(api.issueCertificate).toHaveBeenCalledWith("l8", "c2");
    expect(await screen.findByTestId("certificates-alert")).toHaveTextContent(filled(T.done.issued, { name: "Omar Nabil" }));
  });

  it("says why the server would not", async () => {
    const user = setup();
    vi.mocked(api.issueCertificate).mockRejectedValue(new ApiError(422, "x", { code: "certificate_revoked" }));
    show();
    await user.click(await screen.findByTestId("certificate-issue"));
    const dialog = within(await screen.findByRole("dialog"));
    await user.selectOptions(dialog.getByLabelText(T.column.course), "c1");
    await user.click(await dialog.findByRole("radio", { name: /Omar Nabil/ }));
    await user.click(dialog.getByTestId("issue-submit"));
    expect(await dialog.findByText(T.refused.certificate_revoked)).toBeInTheDocument();
  });
});

describe("who may", () => {
  it("lets whoever only sees the learners look, and change nothing", async () => {
    const user = setup();
    show({ permissions: ["learner.read"] });
    const dialog = await openRow(user, 1);
    expect(await dialog.findByTestId("certificate-pdf")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: T.revoke.open })).toBeNull();
    expect(dialog.queryByRole("button", { name: T.rename.open })).toBeNull();
    expect(screen.queryByTestId("certificate-issue")).toBeNull();
    expect(screen.queryByRole("link", { name: T.design })).toBeNull();
  });

  it("asks nothing for someone who may not see them", () => {
    show({ permissions: ["course.read"] });
    expect(screen.getByText(en.courses.noAccess)).toBeInTheDocument();
    expect(api.listCertificates).not.toHaveBeenCalled();
  });
});
