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
  issued_at: "2026-03-12T10:00:00Z",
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

describe("the certificate itself", () => {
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
