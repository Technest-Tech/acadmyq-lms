import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CertificateChoice, CertificateSettings } from "@/lib/studio-api";
import en from "../../../../messages/en.json";
import { TRAINER_PERMISSIONS } from "../testing";
import { filled, renderInStudio } from "../testing-ui";
import { StudioCertificateDesignScreen } from "./design-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/lms/certificates/design" }));
vi.mock("@/lib/inline-image", () => ({
  inlineImage: vi.fn(async (url: string | null) => (url?.includes("closed") ? null : url && `data:${url}`)),
}));
vi.mock("@/lib/studio-api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/studio-api")>()),
  getCertificateSettings: vi.fn(),
  saveCertificateSettings: vi.fn(),
  saveCourseCertificate: vi.fn(),
}));

import * as api from "@/lib/studio-api";

const T = en.studio.certificates;
const D = en.certificates.designs;
const blank = { ar: "", en: "" };

const choice = (patch: Partial<CertificateChoice> = {}): CertificateChoice => ({
  enabled: true,
  design: 2,
  color: null,
  show_logo: false,
  logo: null,
  signature: null,
  signature2: null,
  min_quiz_average: null,
  text: {
    title: blank,
    presentation: blank,
    body: blank,
    signer_name: blank,
    signer_title: blank,
    signer2_name: blank,
    signer2_title: blank,
  },
  ...patch,
});

const settings = (patch: Partial<CertificateSettings> = {}): CertificateSettings => ({
  site: choice(),
  courses: [
    { id: "c1", title: "Physics", status: "PUBLISHED", mode: "SITE", settings: null },
    { id: "c2", title: "Chemistry", status: "PUBLISHED", mode: "OFF", settings: choice({ enabled: false }) },
  ],
  defaults: {
    name: "Karim School",
    color: "#12836a",
    logo_url: null,
    verify_url: "https://karim.test/verify/C-XXXX-XXXX-XXXX",
    text: {
      title: { ar: "شهادة إتمام", en: "Certificate of Completion" },
      presentation: { ar: "تُمنح إلى", en: "Awarded to" },
      body: { ar: "لإتمام «{course}».", en: "For completing “{course}”." },
      signer_title: { ar: "الإدارة", en: "Administration" },
    },
  },
  designs: [1, 2, 6],
  ...patch,
});

const serve = (patch?: Partial<CertificateSettings>) => {
  const answer = settings(patch);
  vi.mocked(api.getCertificateSettings).mockResolvedValue(answer);
  vi.mocked(api.saveCertificateSettings).mockImplementation(async (site) => ({ ...answer, site }));
  vi.mocked(api.saveCourseCertificate).mockImplementation(async (id, mode, own) => ({
    ...answer,
    courses: answer.courses.map((c) => (c.id === id ? { ...c, mode, settings: mode === "SITE" ? null : own } : c)),
  }));
};
const open = () => renderInStudio(<StudioCertificateDesignScreen />);
const preview = () => within(screen.getByTestId("certificate-preview"));
const words = () => within(screen.getByTestId("certificate-words"));
const save = () => screen.getByTestId("save-certificates");
const pickCourse = async (user: ReturnType<typeof userEvent.setup>, id: string) =>
  user.selectOptions(await screen.findByLabelText(T.scope.label), id);

beforeEach(() => {
  vi.clearAllMocks();
  serve();
});

describe("/lms/certificates/design", () => {
  it("is for whoever may manage the courses", () => {
    renderInStudio(<StudioCertificateDesignScreen />, {
      permissions: TRAINER_PERMISSIONS.filter((p) => p !== "course.manage"),
    });
    expect(screen.getByText(en.courses.noAccess)).toBeInTheDocument();
    expect(api.getCertificateSettings).not.toHaveBeenCalled();
  });

  it("draws the certificate as it is typed, and saves it once", async () => {
    const user = userEvent.setup();
    open();
    // Nothing chosen: today's certificate, in the ready words.
    await screen.findByTestId("certificate-preview");
    expect(preview().getByText("Certificate of Completion")).toBeInTheDocument();
    expect(preview().getByText("For completing “Physics”.")).toBeInTheDocument();
    expect(save()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: D.safa.name }));
    expect(screen.getByRole("button", { name: D.safa.name })).toHaveAttribute("aria-pressed", "true");
    await user.type(words().getByLabelText(T.text.heading), "Well done");
    await user.type(words().getByLabelText(T.text.body), "Passed ");
    await user.click(words().getByRole("button", { name: T.text.addCourse }));
    expect(words().getByLabelText(T.text.body)).toHaveValue("Passed {course}");
    expect(preview().getByText("Well done")).toBeInTheDocument();
    expect(preview().getByText("Passed Physics")).toBeInTheDocument();

    await user.click(save());
    await waitFor(() => expect(screen.getByTestId("save-bar")).toHaveTextContent(T.saved));
    expect(api.saveCertificateSettings).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.saveCertificateSettings).mock.calls[0]![0]).toMatchObject({
      design: 6,
      text: { title: { ar: "", en: "Well done" }, body: { en: "Passed {course}" } },
    });
    expect(save()).toBeDisabled();
  });

  it("writes each language on its own, and starts an empty text from the ready one", async () => {
    const user = userEvent.setup();
    open();
    await screen.findByTestId("certificate-words");
    await user.click(words().getByRole("button", { name: T.language.ar }));
    expect(words().getByLabelText(T.text.heading)).toHaveAttribute("placeholder", "شهادة إتمام");
    await user.click(words().getByRole("button", { name: T.text.startFromReady }));
    expect(words().getByLabelText(T.text.body)).toHaveValue("لإتمام «{course}».");
    expect(preview().getByText("لإتمام «Physics».")).toBeInTheDocument();
    await user.click(words().getByRole("button", { name: T.language.en }));
    expect(words().getByLabelText(T.text.body)).toHaveValue("");
  });

  it("gives a course its own certificate, starting from the site's, and loses nothing on the way", async () => {
    const user = userEvent.setup();
    serve({ site: choice({ design: 6 }) });
    open();
    await pickCourse(user, "c1");
    expect(screen.getByTestId("certificate-mode-hint")).toHaveTextContent(T.scope.followsHint);
    expect(screen.queryByTestId("certificate-words")).toBeNull();

    await user.click(screen.getByRole("button", { name: T.scope.own }));
    await user.type(words().getByLabelText(T.text.heading), "Physics diploma");
    // Off to another course and back: what was typed is still there.
    await pickCourse(user, "c2");
    expect(preview().getByText(T.preview.none)).toBeInTheDocument();
    await pickCourse(user, "c1");
    expect(words().getByLabelText(T.text.heading)).toHaveValue("Physics diploma");

    await user.click(save());
    await waitFor(() => expect(screen.getByTestId("save-bar")).toHaveTextContent(T.saved));
    expect(api.saveCertificateSettings).not.toHaveBeenCalled();
    expect(vi.mocked(api.saveCourseCertificate).mock.calls).toEqual([
      ["c1", "OWN", expect.objectContaining({ design: 6, text: expect.objectContaining({ title: { ar: "", en: "Physics diploma" } }) })],
    ]);
  });

  it("stops certificates for the whole site or for one course", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("switch", { name: T.scope.give }));
    expect(screen.getByText(T.scope.stoppedHint)).toBeInTheDocument();
    expect(preview().getByText(T.preview.none)).toBeInTheDocument();
    await pickCourse(user, "c1");
    await user.click(screen.getByRole("button", { name: T.scope.off }));
    await user.click(save());
    await waitFor(() => expect(screen.getByTestId("save-bar")).toHaveTextContent(T.saved));
    expect(vi.mocked(api.saveCertificateSettings).mock.calls[0]![0].enabled).toBe(false);
    expect(vi.mocked(api.saveCourseCertificate).mock.calls[0]!.slice(0, 2)).toEqual(["c1", "OFF"]);
  });

  it("asks for a quiz average between 1 and 100", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("switch", { name: T.terms.average }));
    const percent = screen.getByLabelText(T.terms.percent);
    expect(percent).toHaveValue(80);
    await user.clear(percent);
    await user.type(percent, "900");
    await user.tab();
    // 90 was the last it could be.
    expect(percent).toHaveValue(90);
    await user.click(save());
    await waitFor(() => expect(api.saveCertificateSettings).toHaveBeenCalled());
    expect(vi.mocked(api.saveCertificateSettings).mock.calls[0]![0].min_quiz_average).toBe(90);
  });

  it("adds a second signature, and takes it off whole", async () => {
    const user = userEvent.setup();
    serve({ site: choice({ signature: { id: "s1", url: "https://files.test/s1.png" } }) });
    open();
    expect(await screen.findByRole("img", { name: T.signatures.picture })).toHaveAttribute("src", "https://files.test/s1.png");
    await user.click(screen.getByRole("button", { name: T.signatures.addSecond }));
    await user.type(screen.getByLabelText(T.signatures.name2), "Dr. Mona");
    expect(preview().getByText("Dr. Mona")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: T.signatures.removeSecond }));
    expect(preview().queryByText("Dr. Mona")).toBeNull();
    await user.click(screen.getByRole("button", { name: filled(T.picture.remove, { label: T.signatures.picture }) }));
    await user.click(save());
    await waitFor(() => expect(api.saveCertificateSettings).toHaveBeenCalled());
    expect(vi.mocked(api.saveCertificateSettings).mock.calls[0]![0]).toMatchObject({ signature: null, signature2: null });
  });

  it("says so when the site's logo cannot be read for printing", async () => {
    serve({ site: choice({ show_logo: true }), defaults: { ...settings().defaults, logo_url: "https://closed.test/logo.png" } });
    open();
    expect(await screen.findByTestId("logo-unreadable")).toHaveTextContent(T.logo.unreadable);
  });

  it("keeps what was typed when the save does not go through", async () => {
    const user = userEvent.setup();
    vi.mocked(api.saveCertificateSettings).mockRejectedValue(new Error("x"));
    open();
    await user.click(await screen.findByRole("button", { name: D.noor.name }));
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(T.saveFailed);
    expect(screen.getByRole("button", { name: D.noor.name })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: T.discard }));
    expect(screen.getByRole("button", { name: D.andalus.name })).toHaveAttribute("aria-pressed", "true");
  });
});
