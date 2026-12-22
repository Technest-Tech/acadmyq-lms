import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ar from "../../../../messages/ar.json";
import en from "../../../../messages/en.json";
import { ApiError } from "@/lib/api";
import * as studioApi from "@/lib/studio-api";
import { renderInStudio } from "../testing-ui";
import { StudioWatchScreen } from "./watch-screen";

vi.mock("@/lib/studio-api", async (original) => ({
  ...(await original<typeof studioApi>()),
  getWatchSettings: vi.fn(),
  setWatchSettings: vi.fn(),
}));

const W = en.studio.watch;
const none: studioApi.WatchSettings = { max_devices: null, name_on_video: false, learners_over: { "1": 12, "2": 3, "3": 0 } };

function open(options: Parameters<typeof renderInStudio>[1] = {}) {
  return renderInStudio(<StudioWatchScreen />, { permissions: ["course.read", "settings.manage"], ...options });
}

beforeEach(() => {
  vi.mocked(studioApi.getWatchSettings).mockReset().mockResolvedValue(none);
  vi.mocked(studioApi.setWatchSettings).mockReset().mockImplementation(async (change) => ({ ...none, ...change }));
});

describe("StudioWatchScreen", () => {
  it("says how many learners a lower number signs out before it is saved, and saves only on the button", async () => {
    const user = userEvent.setup();
    open();
    const list = await screen.findByLabelText(W.devicesLabel);
    expect(list).toHaveDisplayValue(W.noLimit);
    expect(screen.getByTestId("watch-save-devices")).toBeDisabled();

    await user.selectOptions(list, "2");

    expect(screen.getByTestId("watch-over")).toHaveTextContent(/^3 learners/);
    expect(studioApi.setWatchSettings).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("watch-save-devices"));

    expect(studioApi.setWatchSettings).toHaveBeenCalledWith({ max_devices: 2 });
    expect(await screen.findByText(W.saved)).toBeInTheDocument();
    expect(screen.queryByTestId("watch-over")).toBeNull();
  });

  it("warns of nobody when nobody is over, and can go back to no limit", async () => {
    vi.mocked(studioApi.getWatchSettings).mockResolvedValue({ ...none, max_devices: 2 });
    const user = userEvent.setup();
    open();
    const list = await screen.findByLabelText(W.devicesLabel);

    await user.selectOptions(list, "3");
    expect(screen.queryByTestId("watch-over")).toBeNull();

    await user.selectOptions(list, W.noLimit);
    await user.click(screen.getByTestId("watch-save-devices"));
    expect(studioApi.setWatchSettings).toHaveBeenCalledWith({ max_devices: null });
  });

  it("turns the name on at once, and promises no more than it does", async () => {
    const user = userEvent.setup();
    open();
    const toggle = await screen.findByRole("switch", { name: W.nameSwitch });
    expect(screen.getByTestId("watch-name")).toHaveTextContent("does not stop anyone recording");

    await user.click(toggle);

    expect(studioApi.setWatchSettings).toHaveBeenCalledWith({ name_on_video: true });
    await waitFor(() => expect(toggle).toBeChecked());
  });

  it("leaves both where they were when saving fails, and says so", async () => {
    vi.mocked(studioApi.setWatchSettings).mockRejectedValue(new ApiError(500, "The server did not answer.", {}));
    const user = userEvent.setup();
    open();

    await user.click(await screen.findByRole("switch", { name: W.nameSwitch }));
    expect(await screen.findByText(W.saveFailed)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: W.nameSwitch })).not.toBeChecked();
  });

  it("offers a retry when it could not load, and is closed to a helper", async () => {
    vi.mocked(studioApi.getWatchSettings).mockRejectedValueOnce(new ApiError(502, "Gateway down.", {}));
    const user = userEvent.setup();
    const page = open();
    expect(await screen.findByText(W.loadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: en.studio.courses.retry }));
    expect(await screen.findByLabelText(W.devicesLabel)).toBeInTheDocument();
    page.unmount();

    vi.mocked(studioApi.getWatchSettings).mockClear();
    open({ permissions: ["course.read"] });
    expect(screen.queryByTestId("studio-watch")).toBeNull();
    expect(studioApi.getWatchSettings).not.toHaveBeenCalled();
  });

  it("counts devices in Arabic as Arabic does", async () => {
    open({ locale: "ar" });
    const list = await screen.findByLabelText(ar.studio.watch.devicesLabel);
    expect(Array.from(list.querySelectorAll("option"), (o) => o.textContent)).toEqual(
      expect.arrayContaining(["بلا حد", "جهاز واحد", "جهازان"]),
    );
  });
});
