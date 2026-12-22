import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Lesson, MediaAsset, MediaStatus } from "@/lib/api";
import arMessages from "../../../../messages/ar.json";
import { LessonDialog } from "./lesson-dialog";
import { lessonFixture, renderStudio } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/lms/courses/c1" }));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  addLesson: vi.fn(),
  updateLesson: vi.fn(),
  requestMediaUpload: vi.fn(),
  uploadFileToTarget: vi.fn(),
  confirmMediaUploaded: vi.fn(),
  getMediaAsset: vi.fn(),
  retryMediaProcessing: vi.fn(),
}));

import * as api from "@/lib/api";

const C = arMessages.courses;
const S = arMessages.studio.courses.lesson;

const asset = (status: MediaStatus, extra: Partial<MediaAsset> = {}): MediaAsset => ({
  id: "v1",
  kind: "VIDEO",
  status,
  size_bytes: 1024,
  duration_seconds: null,
  original_filename: "lecture.mp4",
  error: null,
  can_retry: false,
  ...extra,
});

/** The file on its way: the test says how far it is, and when it arrives. */
let upload: { progress: (percent: number) => void; arrive: () => void };

function open(lesson?: Lesson) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  renderStudio(
    <LessonDialog courseId="c1" sectionId="s1" sectionTitle="Basics" lesson={lesson} onClose={onClose} onSaved={onSaved} />,
  );
  const dialog = within(screen.getByRole("dialog"));
  const pick = () =>
    fireEvent.change(dialog.getByLabelText(C.media.choose), {
      target: { files: [new File(["bytes"], "lecture.mp4", { type: "video/mp4" })] },
    });
  return { dialog, pick, onClose, onSaved, user: userEvent.setup() };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.requestMediaUpload).mockResolvedValue({
    mediaAssetId: "v1",
    upload: { url: "https://storage.example/put", method: "PUT", headers: {} },
  });
  vi.mocked(api.uploadFileToTarget).mockImplementation(
    (_target, _file, onProgress) =>
      new Promise((resolve) => {
        upload = { progress: (p) => onProgress?.(p), arrive: () => resolve() };
      }),
  );
  vi.mocked(api.confirmMediaUploaded).mockResolvedValue({ status: "PROCESSING", size_bytes: 1024 });
  vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
  vi.mocked(api.addLesson).mockResolvedValue({ lessonId: "l9" } as Awaited<ReturnType<typeof api.addLesson>>);
});

describe("adding a lesson in the studio", () => {
  it("uploads a video with its progress, and may be saved while it is still processed", async () => {
    const { dialog, pick, onSaved, user } = open();
    await user.type(dialog.getByLabelText(C.lesson.title), "Welcome");
    expect(dialog.getByTestId("save-lesson")).toBeDisabled();

    pick();
    await waitFor(() => expect(api.uploadFileToTarget).toHaveBeenCalled());
    act(() => upload.progress(40));
    expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "40");
    expect(dialog.getByText(S.keepOpen)).toBeInTheDocument();
    expect(dialog.getByTestId("save-lesson")).toBeDisabled();

    await act(async () => upload.arrive());
    expect(await dialog.findByText(C.media.processingLeave)).toBeInTheDocument();
    await user.click(dialog.getByRole("switch", { name: S.preview }));
    await user.click(dialog.getByTestId("save-lesson"));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.addLesson).toHaveBeenCalledWith("c1", {
      section_id: "s1",
      type: "VIDEO_UPLOAD",
      title: "Welcome",
      media_asset_id: "v1",
      is_preview: true,
    });
  });

  it("asks before closing throws away a file that is still being sent", async () => {
    const { dialog, pick, onClose, user } = open();
    pick();
    await waitFor(() => expect(api.uploadFileToTarget).toHaveBeenCalled());

    await user.click(dialog.getByRole("button", { name: C.form.cancel }));
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.getByText(S.uploadWarning)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: S.keepUploading }));
    expect(dialog.queryByText(S.uploadWarning)).toBeNull();
    await user.click(dialog.getByRole("button", { name: C.form.cancel }));
    await user.click(dialog.getByTestId("lesson-stop-upload"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("still has the uploaded video after a look at another kind", async () => {
    const { dialog, pick, user } = open();
    pick();
    await waitFor(() => expect(api.uploadFileToTarget).toHaveBeenCalled());
    await act(async () => upload.arrive());
    await dialog.findByText(C.media.processingLeave);

    await user.click(dialog.getByRole("button", { name: C.lesson.types.TEXT }));
    expect(dialog.getByTestId("video-upload")).not.toBeVisible();
    await user.click(dialog.getByRole("button", { name: C.lesson.types.VIDEO_UPLOAD }));
    expect(dialog.getByText(C.media.processingLeave)).toBeVisible();
    expect(api.requestMediaUpload).toHaveBeenCalledTimes(1);
  });

  it("says the storage is full and where to go, instead of 'try again' alone", async () => {
    vi.mocked(api.requestMediaUpload).mockRejectedValue(new api.ApiError(402, "full", { code: "storage_limit_reached" }));
    const { dialog, pick } = open();
    pick();
    const error = within(await dialog.findByTestId("upload-error"));
    expect(error.getByText(C.media.storageFull)).toBeInTheDocument();
    expect(error.getByRole("link", { name: arMessages.studio.plan.open })).toHaveAttribute("href", "/lms/plan");
  });

  it("keeps the form and says why when the save is refused", async () => {
    vi.mocked(api.addLesson).mockRejectedValue(new Error("That link is not a YouTube video"));
    const { dialog, onSaved, user } = open();
    await user.type(dialog.getByLabelText(C.lesson.title), "Welcome");
    await user.click(dialog.getByRole("button", { name: C.lesson.types.YOUTUBE }));
    await user.type(dialog.getByLabelText(C.lesson.youtubeUrl), "nope");
    await user.click(dialog.getByTestId("save-lesson"));
    expect(await dialog.findByText("That link is not a YouTube video")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(dialog.getByLabelText(C.lesson.title)).toHaveValue("Welcome");
  });
});

describe("editing a lesson whose video failed", () => {
  it("processes the stored file again without a new upload", async () => {
    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("FAILED", { can_retry: true, error: "ffmpeg: bad data" }));
    vi.mocked(api.retryMediaProcessing).mockResolvedValue({ status: "PROCESSING", size_bytes: 1024 });
    const { dialog, user } = open(lessonFixture("l1", { type: "VIDEO_UPLOAD", media_asset_id: "v1", media_status: "FAILED" }));

    expect(await dialog.findByText(C.media.processingFailedRetry)).toBeInTheDocument();
    expect(dialog.queryByText(/ffmpeg/)).toBeNull();
    expect(dialog.getByRole("button", { name: C.media.uploadAnother })).toBeInTheDocument();

    vi.mocked(api.getMediaAsset).mockResolvedValue(asset("PROCESSING"));
    await user.click(dialog.getByRole("button", { name: C.media.retryProcessing }));
    expect(api.retryMediaProcessing).toHaveBeenCalledWith("v1");
    expect(await dialog.findByText(C.media.processing)).toBeInTheDocument();
    expect(api.requestMediaUpload).not.toHaveBeenCalled();
  });
});
