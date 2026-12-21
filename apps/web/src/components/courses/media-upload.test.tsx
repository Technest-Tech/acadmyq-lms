import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAsset, MediaStatus } from "@/lib/api";
import enMessages from "../../../messages/en.json";
import { MediaUpload } from "./media-upload";

vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  requestMediaUpload: vi.fn(),
  uploadFileToTarget: vi.fn(),
  confirmMediaUploaded: vi.fn(),
  getMediaAsset: vi.fn(),
  retryMediaProcessing: vi.fn(),
}));

import * as api from "@/lib/api";

const M = enMessages.courses.media;

function asset(status: MediaStatus, extra: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: "asset-1",
    kind: "VIDEO",
    status,
    size_bytes: 1024,
    duration_seconds: null,
    original_filename: "lecture.mp4",
    error: null,
    can_retry: false,
    ...extra,
  };
}

function renderUpload(props: Partial<Parameters<typeof MediaUpload>[0]> = {}) {
  const onChange = vi.fn();
  const view = render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <MediaUpload kind="VIDEO" accept="video/*" onChange={onChange} {...props} />
    </NextIntlClientProvider>,
  );
  return { onChange, ...view };
}

/** Let resolved promises and the timers they schedule run, `ms` of fake time at a go. */
async function advance(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function pickFile(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["video-bytes"], "lecture.mp4", { type: "video/mp4" });
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(api.requestMediaUpload).mockResolvedValue({
    mediaAssetId: "asset-1",
    upload: { url: "https://storage.example/put", method: "PUT", headers: {} },
  });
  vi.mocked(api.uploadFileToTarget).mockResolvedValue();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("MediaUpload — an asset that was already uploaded (the editor is reopened)", () => {
  it("reads the state from the server and follows a video that is still processing to ready", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    const { onChange } = renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();

    expect(api.getMediaAsset).toHaveBeenCalledWith("asset-1");
    expect(screen.getByText(M.processing)).toBeInTheDocument();
    // The trainer is told they do not have to wait here.
    expect(screen.getByText(M.processingLeave)).toBeInTheDocument();

    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("READY"));
    await advance(2000);

    expect(screen.getByText("lecture.mp4")).toBeInTheDocument();
    expect(screen.queryByText(M.processing)).not.toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith("asset-1");
  });

  it("shows a failed video as failed, and processes it again without a new upload", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(
      asset("FAILED", { error: "ffmpeg/ffprobe failed: Invalid data", can_retry: true }),
    );
    const { onChange } = renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();

    expect(screen.getByText(M.processingFailedRetry)).toBeInTheDocument();
    // The raw tool output is not what a trainer should read.
    expect(screen.queryByText(/ffprobe/)).not.toBeInTheDocument();
    // The lesson still points at this asset; a failure on reopen must not detach it.
    expect(onChange).not.toHaveBeenCalledWith(null);

    vi.mocked(api.retryMediaProcessing).mockResolvedValue({ status: "PROCESSING", size_bytes: 1024 });
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    fireEvent.click(screen.getByRole("button", { name: M.retryProcessing }));
    await advance();

    expect(api.retryMediaProcessing).toHaveBeenCalledWith("asset-1");
    expect(api.requestMediaUpload).not.toHaveBeenCalled();
    expect(screen.getByText(M.processing)).toBeInTheDocument();
  });

  it("offers only a new upload when a failed video has no stored source left", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("FAILED", { can_retry: false }));
    renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();

    expect(screen.getByText(M.processingFailed)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: M.retryProcessing })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: M.uploadAnother })).toBeInTheDocument();
  });
});

describe("MediaUpload — we stopped asking is not the same as it failed", () => {
  it("after the wait runs out says the video is still processing, and checks again on request", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();
    await advance(61 * 60 * 1000);

    expect(screen.getByText(M.stillProcessing)).toBeInTheDocument();
    expect(screen.queryByText(M.processingFailed)).not.toBeInTheDocument();
    expect(screen.queryByText(M.processingFailedRetry)).not.toBeInTheDocument();

    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("READY"));
    fireEvent.click(screen.getByRole("button", { name: M.checkStatus }));
    await advance();

    expect(screen.getByText("lecture.mp4")).toBeInTheDocument();
  });

  it("when the status cannot be read says so, and does not call the file failed", async () => {
    vi.mocked(api.getMediaAsset).mockRejectedValue(new TypeError("Failed to fetch"));
    renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();
    await advance(60 * 1000);

    expect(screen.getByText(M.statusUnreachable)).toBeInTheDocument();
    expect(screen.queryByText(M.processingFailed)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: M.checkStatus })).toBeInTheDocument();
  });

  it("offers to start a video again when the server says nobody is working on it", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING", { can_retry: true }));
    renderUpload({ assetId: "asset-1", acceptProcessing: true });
    await advance();

    expect(screen.getByText(M.processingStuck)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: M.retryProcessing })).toBeInTheDocument();
  });
});

describe("MediaUpload — a new upload", () => {
  it("hands the lesson its video as soon as the upload is confirmed, while it still processes", async () => {
    vi.mocked(api.confirmMediaUploaded).mockResolvedValue({ status: "PROCESSING", size_bytes: 11 });
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    const { onChange, container } = renderUpload({ acceptProcessing: true });

    pickFile(container);
    await advance();

    expect(onChange).toHaveBeenLastCalledWith("asset-1");
    expect(screen.getByText(M.processing)).toBeInTheDocument();
    expect(screen.getByText(M.processingLeave)).toBeInTheDocument();
  });

  it("without that option still waits for READY before handing anything over", async () => {
    vi.mocked(api.confirmMediaUploaded).mockResolvedValue({ status: "PROCESSING", size_bytes: 11 });
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    const { onChange, container } = renderUpload();

    pickFile(container);
    await advance();
    expect(onChange).not.toHaveBeenCalledWith("asset-1");
    expect(screen.queryByText(M.processingLeave)).not.toBeInTheDocument();

    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("READY"));
    await advance(2000);
    expect(onChange).toHaveBeenLastCalledWith("asset-1");
  });

  it("explains an expired upload link in plain words", async () => {
    vi.mocked(api.uploadFileToTarget).mockRejectedValue(new api.MediaUploadError(403));
    const { onChange, container } = renderUpload({ acceptProcessing: true });

    pickFile(container);
    await advance();

    expect(screen.getByText(M.uploadExpired)).toBeInTheDocument();
    expect(api.confirmMediaUploaded).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  // The plan's media storage is full (402 storage_limit_reached, docs/lms/v1 V1-06): the trainer is
  // told that in their own language, not handed the API's English sentence.
  it("says the plan's storage is full when the server refuses the reservation for that", async () => {
    vi.mocked(api.requestMediaUpload).mockRejectedValue(
      new api.ApiError(402, "Your plan storage is full.", { code: "storage_limit_reached" }),
    );
    const { onChange, container } = renderUpload({ acceptProcessing: true });

    pickFile(container);
    await advance();

    expect(screen.getByText(M.storageFull)).toBeInTheDocument();
    expect(screen.queryByText("Your plan storage is full.")).not.toBeInTheDocument();
    expect(api.uploadFileToTarget).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("says the same when the file arrived but no longer fits at the confirm", async () => {
    vi.mocked(api.confirmMediaUploaded).mockRejectedValue(
      new api.ApiError(402, "Your plan storage is full.", { code: "storage_limit_reached" }),
    );
    const { onChange, container } = renderUpload({ acceptProcessing: true });

    pickFile(container);
    await advance();

    expect(screen.getByText(M.storageFull)).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("says the upload was cut off when the connection drops, and promises no resume", async () => {
    vi.mocked(api.uploadFileToTarget).mockRejectedValue(new api.MediaUploadError(null));
    const { container } = renderUpload({ acceptProcessing: true });

    pickFile(container);
    await advance();

    expect(screen.getByText(M.uploadInterrupted)).toBeInTheDocument();
    expect(M.uploadInterrupted).toMatch(/upload the file again/i);
    expect(M.uploadInterrupted).not.toMatch(/resume|continue/i);
  });

  it("asks the server again when the confirm is lost on the way, instead of failing the upload", async () => {
    vi.mocked(api.confirmMediaUploaded)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ status: "READY", size_bytes: 11 });
    const { onChange, container } = renderUpload();

    pickFile(container);
    await advance();
    await advance(2000);

    expect(api.confirmMediaUploaded).toHaveBeenCalledTimes(2);
    expect(api.uploadFileToTarget).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("asset-1");
  });
});
