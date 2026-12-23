import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LearnApiError } from "@/lib/learn-api";
import { describeBothLooks, renderInSite } from "@/test/learn-site";
import arMessages from "../../../../../../messages/ar.json";
import { VerifyScreen } from "./verify-screen";

const api = vi.hoisted(() => ({ learnCheckCertificate: vi.fn() }));
vi.mock("@/lib/learn-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/learn-api")>()),
  ...api,
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ academy: "noor", serial: "C-7KLM-3QPR-9TVX" }) }));

const V = arMessages.learn.verify;
const CHECK = {
  status: "VALID",
  serial: "C-7KLM-3QPR-9TVX",
  learner_name: "منى أحمد",
  course_title: "التجويد للمبتدئين",
  issued_on: "2026-12-24",
};
const show = () => renderInSite(<VerifyScreen />, { locale: "ar" });
const said = (words: string) => words.replace("{name}", "Noor").replace("{serial}", CHECK.serial);

beforeEach(() => {
  api.learnCheckCertificate.mockReset();
});

describeBothLooks("checking a certificate", () => {
  it("says it is valid, with what is printed on it", async () => {
    api.learnCheckCertificate.mockResolvedValue(CHECK);
    show();
    expect(await screen.findByRole("heading", { level: 1, name: V.valid.title })).toBeInTheDocument();
    expect(api.learnCheckCertificate).toHaveBeenCalledWith("noor", CHECK.serial);
    expect(screen.getByText(said(V.valid.hint))).toBeInTheDocument();
    expect(screen.getByText("منى أحمد")).toBeInTheDocument();
    expect(screen.getByText("التجويد للمبتدئين")).toBeInTheDocument();
    expect(screen.getByText(/24 ديسمبر 2026|٢٤ ديسمبر ٢٠٢٦/)).toBeInTheDocument();
  });

  it("says it was revoked, before anything else", async () => {
    api.learnCheckCertificate.mockResolvedValue({ ...CHECK, status: "REVOKED" });
    show();
    expect(await screen.findByRole("heading", { level: 1, name: V.revoked.title })).toBeInTheDocument();
    expect(screen.queryByText(V.valid.title)).toBeNull();
    expect(screen.getByText("منى أحمد")).toBeInTheDocument();
  });

  it("says nobody was given that number", async () => {
    api.learnCheckCertificate.mockRejectedValue(new LearnApiError(404, "x"));
    show();
    expect(await screen.findByRole("heading", { level: 1, name: V.unknown.title })).toBeInTheDocument();
    expect(screen.getByText(said(V.unknown.hint))).toBeInTheDocument();
  });

  it("never calls a certificate false because it could not ask", async () => {
    api.learnCheckCertificate.mockRejectedValueOnce(new LearnApiError(429, "x"));
    api.learnCheckCertificate.mockResolvedValue(CHECK);
    show();
    expect(await screen.findByText(V.failed.busy)).toBeInTheDocument();
    expect(screen.queryByText(V.unknown.title)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: arMessages.learn.new.retry }));
    expect(await screen.findByText(V.valid.title)).toBeInTheDocument();
  });
});
