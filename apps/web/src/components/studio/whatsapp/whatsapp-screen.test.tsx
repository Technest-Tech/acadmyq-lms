import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";
import * as api from "@/lib/api";
import * as studioApi from "@/lib/studio-api";
import { STUDIO_CAPABILITIES } from "../testing";
import { renderInStudio } from "../testing-ui";
import { StudioWhatsAppScreen } from "./whatsapp-screen";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof api>()),
  getAcademyWhatsApp: vi.fn(),
  connectAcademyWhatsApp: vi.fn(),
  logoutAcademyWhatsApp: vi.fn(),
}));
vi.mock("@/lib/studio-api", async (original) => ({
  ...(await original<typeof studioApi>()),
  getCourseMessages: vi.fn(),
  setCourseMessages: vi.fn(),
}));

const W = en.studio.whatsapp;
const S = en.settings.whatsapp;
const off = { state: "disconnected", qr: null, phone: null, last_connected_at: null } as api.AcademyWhatsApp;
const on = { ...off, state: "connected", phone: "201001234567" } as api.AcademyWhatsApp;

function open(options: Parameters<typeof renderInStudio>[1] = {}) {
  return renderInStudio(<StudioWhatsAppScreen />, {
    permissions: ["course.read", "settings.manage"],
    capabilities: [...STUDIO_CAPABILITIES, "whatsapp.automation"],
    ...options,
  });
}

beforeEach(() => {
  vi.mocked(api.getAcademyWhatsApp).mockReset().mockResolvedValue(off);
  vi.mocked(api.connectAcademyWhatsApp).mockReset().mockResolvedValue({ ...off, state: "qr", qr: "data:image/png;base64,AA" } as api.AcademyWhatsApp);
  vi.mocked(api.logoutAcademyWhatsApp).mockReset().mockResolvedValue(off);
  vi.mocked(studioApi.getCourseMessages).mockReset().mockResolvedValue({ enabled: false });
  vi.mocked(studioApi.setCourseMessages).mockReset().mockImplementation(async (enabled) => ({ enabled }));
});

describe("StudioWhatsAppScreen", () => {
  it("pairs a number by its code", async () => {
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByTestId("whatsapp-connect"));

    const pairing = await screen.findByTestId("whatsapp-pairing");
    expect(within(pairing).getByAltText(S.qrAlt)).toHaveAttribute("src", "data:image/png;base64,AA");
    expect(within(pairing).getByRole("status")).toHaveTextContent(S.waiting);
  });

  it("turns the messages on, and says so when there is no number to send them from", async () => {
    const user = userEvent.setup();
    open();

    const toggle = await screen.findByRole("switch", { name: W.switch });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByTestId("whatsapp-waiting-number")).toBeNull();

    await user.click(toggle);

    expect(studioApi.setCourseMessages).toHaveBeenCalledWith(true);
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByTestId("whatsapp-waiting-number")).toHaveTextContent(W.needsNumber);
  });

  it("shows the linked number, without a warning, and asks before unlinking it", async () => {
    vi.mocked(api.getAcademyWhatsApp).mockResolvedValue(on);
    vi.mocked(studioApi.getCourseMessages).mockResolvedValue({ enabled: true });
    const user = userEvent.setup();
    open();

    expect(await screen.findByTestId("whatsapp-connected")).toHaveTextContent("+201001234567");
    expect(await screen.findByRole("switch", { name: W.switch })).toBeChecked();
    expect(screen.queryByTestId("whatsapp-waiting-number")).toBeNull();

    await user.click(screen.getByRole("button", { name: S.unlink }));
    expect(api.logoutAcademyWhatsApp).not.toHaveBeenCalled();
    await user.click(await screen.findByTestId("confirm-action"));
    expect(await screen.findByTestId("whatsapp-disconnected")).toBeInTheDocument();
  });

  it("keeps the switch where it was when saving fails, and says so", async () => {
    vi.mocked(studioApi.setCourseMessages).mockRejectedValue(new api.ApiError(500, "The server did not answer.", {}));
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole("switch", { name: W.switch }));

    expect(await screen.findByText(W.saveFailed)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: W.switch })).not.toBeChecked();
  });

  it("offers a retry when the page could not load", async () => {
    vi.mocked(api.getAcademyWhatsApp).mockRejectedValueOnce(new api.ApiError(502, "Gateway down.", {}));
    const user = userEvent.setup();
    open();

    expect(await screen.findByText(`${S.unreachableTitle}. ${S.unreachableBody}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: S.retry }));
    expect(await screen.findByTestId("whatsapp-connect")).toBeInTheDocument();
  });

  it("is closed to a plan without WhatsApp and to a helper, and asks the server nothing", () => {
    open({ capabilities: STUDIO_CAPABILITIES }).unmount();
    open({ permissions: ["course.read"] });

    expect(screen.queryByTestId("studio-whatsapp")).toBeNull();
    expect(api.getAcademyWhatsApp).not.toHaveBeenCalled();
    expect(studioApi.getCourseMessages).not.toHaveBeenCalled();
  });

  it("reads in Arabic", async () => {
    open({ locale: "ar" });
    expect(await screen.findByRole("heading", { level: 1, name: ar.studio.whatsapp.title })).toBeInTheDocument();
  });
});
