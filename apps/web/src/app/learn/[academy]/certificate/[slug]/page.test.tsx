import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LearnApiError } from "@/lib/learn-api";
import { describeBothLooks, renderInSite, type LearnFixture } from "@/test/learn-site";
import arMessages from "../../../../../../messages/ar.json";
import CertificatePage from "./page";

/** The page around a certificate. The certificate is one document, whichever look surrounds it. */

const api = vi.hoisted(() => ({ learnCertificate: vi.fn() }));

vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ academy: "noor", slug: "tajweed" }),
}));

const T = arMessages.learn;
const CERT = {
  serial: "NOOR-0001",
  learner_name: "منى أحمد",
  course_title: "التجويد للمبتدئين",
  issued_on: "2026-03-12",
  verify_url: "https://noor.test/verify/C-7KLM-3QPR-9TVX",
  design: 2,
  content: {
    academyNameEn: "Noor",
    academyNameAr: "نور",
    titleEn: "Certificate of Completion",
    titleAr: "شهادة إتمام",
    presentationEn: "Awarded to",
    presentationAr: "تُمنح إلى",
    bodyEn: "For completing the course.",
    bodyAr: "تقديرًا لإتمام الدورة.",
    signatoryNameEn: "Noor",
    signatoryNameAr: "نور",
    signatoryTitleEn: "Administration",
    signatoryTitleAr: "الإدارة",
    accentColor: "#0e7c5a",
    showLogo: false,
  },
  logo_url: null,
  signature_urls: [null, null],
};

const show = (fixture: LearnFixture = {}) =>
  renderInSite(<CertificatePage />, { locale: "ar", ...fixture });

/** The document's own drawing. The ids React makes for its gradients count up from page to page. */
const drawn = () =>
  document
    .querySelector(".certificate-scale-inner")!
    .innerHTML.replace(/andalus-([a-z]+)-r[0-9a-z]+/g, "andalus-$1");

beforeEach(() => {
  api.learnCertificate.mockReset();
});

describeBothLooks("the certificate page", () => {
  it("shows the certificate and prints it", async () => {
    api.learnCertificate.mockResolvedValue(CERT);
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    show();
    expect(
      await screen.findByRole("heading", { level: 1, name: T.certificate.pageTitle }),
    ).toBeInTheDocument();
    expect(screen.getByText("NOOR-0001")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: T.certificate.download })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: T.certificate.print }));
    expect(print).toHaveBeenCalled();
    print.mockRestore();
  });

  it("asks for an account first, then shows it", async () => {
    api.learnCertificate.mockRejectedValueOnce(new LearnApiError(401, "x"));
    api.learnCertificate.mockResolvedValue(CERT);
    show();
    fireEvent.click(await screen.findByRole("button", { name: T.certificate.signIn }));
    expect(await screen.findByText(T.certificate.pageTitle)).toBeInTheDocument();
  });

  it("leads back to the lessons when it is not earned yet", async () => {
    api.learnCertificate.mockRejectedValue(new LearnApiError(404, "x"));
    show();
    expect(await screen.findByRole("link", { name: T.certificate.keepLearning })).toHaveAttribute(
      "href",
      "/learn/noor/watch/tajweed",
    );
  });
});

describeBothLooks("sharing a certificate", () => {
  it("copies the page that checks it, and fills LinkedIn's form", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    api.learnCertificate.mockResolvedValue(CERT);
    show();
    fireEvent.click(await screen.findByRole("button", { name: T.certificate.copyLink }));
    expect(writeText).toHaveBeenCalledWith(CERT.verify_url);
    expect(await screen.findByRole("button", { name: T.certificate.linkCopied })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: CERT.verify_url })).toHaveAttribute("href", CERT.verify_url);

    const linkedin = new URL(screen.getByRole("link", { name: T.certificate.linkedin }).getAttribute("href")!);
    expect(linkedin.origin + linkedin.pathname).toBe("https://www.linkedin.com/profile/add");
    expect(Object.fromEntries(linkedin.searchParams)).toEqual({
      startTask: "CERTIFICATION_NAME",
      name: "التجويد للمبتدئين",
      organizationName: "Noor",
      issueYear: "2026",
      issueMonth: "3",
      certId: "NOOR-0001",
      certUrl: CERT.verify_url,
    });
  });

  it("offers nothing to share on a site with no address of its own", async () => {
    api.learnCertificate.mockResolvedValue({ ...CERT, verify_url: null });
    show();
    expect(await screen.findByText("NOOR-0001")).toBeInTheDocument();
    expect(screen.queryByText(T.certificate.shareTitle)).toBeNull();
  });
});

describeBothLooks("a course without a certificate for this learner", () => {
  const refused = (body: object) =>
    api.learnCertificate.mockRejectedValue(new LearnApiError(404, "x", body));

  it("says when the course gives none", async () => {
    refused({ code: "certificate_not_offered" });
    show();
    expect(await screen.findByText(T.certificate.none)).toBeInTheDocument();
    expect(screen.queryByText(T.certificate.notEarned)).toBeNull();
    expect(screen.getByRole("link", { name: T.certificate.backToCourse })).toHaveAttribute("href", "/learn/noor/watch/tajweed");
  });

  it("says when the trainer took it back, and does not send them to finish what is finished", async () => {
    refused({ code: "certificate_revoked" });
    show();
    expect(await screen.findByText(T.certificate.revoked)).toBeInTheDocument();
    expect(screen.queryByText(T.certificate.notEarned)).toBeNull();
    expect(screen.getByRole("link", { name: T.certificate.backToCourse })).toHaveAttribute("href", "/learn/noor/watch/tajweed");
  });

  it("says which average it takes, and what theirs is", async () => {
    refused({ code: "certificate_average_low", needed: 80, average: 65 });
    show();
    expect(
      await screen.findByText(T.certificate.averageLowHint.replace("{average}", "65").replace("{needed}", "80")),
    ).toBeInTheDocument();
  });
});

describe("the certificate itself", () => {
  it("prints the design, the words and the pictures the trainer chose", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) })),
    );
    api.learnCertificate.mockResolvedValue({
      ...CERT,
      design: 6,
      content: { ...CERT.content, titleAr: "شهادة اجتياز", showLogo: true },
      logo_url: "https://cdn.test/logo.png",
      signature_urls: ["https://cdn.test/sign.png", null],
    });
    show({ value: { look: "new" } });
    expect((await screen.findAllByText("شهادة اجتياز")).length).toBeGreaterThan(0);
    // As data, never as links: a picture from another host would leave the PDF empty.
    const pictures = [...document.querySelectorAll(".certificate-scale-inner img")].map((img) => img.getAttribute("src"));
    expect(pictures).toHaveLength(2);
    expect(pictures.map((src) => src?.slice(0, 14))).toEqual(["data:image/png", "data:image/png"]);
    vi.unstubAllGlobals();
  });

  it("is the same document in both looks", async () => {
    api.learnCertificate.mockResolvedValue(CERT);
    show({ value: { look: "classic" } });
    await screen.findByText(T.certificate.pageTitle);
    const classic = drawn();
    document.body.innerHTML = "";
    show({ value: { look: "new" } });
    await screen.findByText(T.certificate.pageTitle);
    expect(classic).toContain("التجويد للمبتدئين");
    expect(drawn()).toBe(classic);
  });

  it("can be asked for again when it did not load, in the new look", async () => {
    api.learnCertificate.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.learnCertificate.mockResolvedValue(CERT);
    show({ value: { look: "new" } });
    fireEvent.click(await screen.findByRole("button", { name: T.new.retry }));
    await waitFor(() => expect(screen.getByText(T.certificate.pageTitle)).toBeInTheDocument());
  });
});
