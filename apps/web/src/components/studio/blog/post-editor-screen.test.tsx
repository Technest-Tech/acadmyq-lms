import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import enMessages from "../../../../messages/en.json";
import { renderInStudio } from "../testing-ui";
import { StudioPostEditor } from "./post-editor-screen";
import { postDetailFixture } from "./testing";

const push = vi.fn();
const router = { push: (href: string) => push(href) };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getBlogPost: vi.fn(),
  updateBlogPost: vi.fn(),
  setBlogPostStatus: vi.fn(),
  deleteBlogPost: vi.fn(),
  requestMediaUpload: vi.fn(),
  uploadFileToTarget: vi.fn(),
  confirmMediaUploaded: vi.fn(),
}));

import * as api from "@/lib/api";

const B = enMessages.studio.blog;
const OLD = enMessages.blog;
const S = enMessages.studio.courses;

const draft = postDetailFixture();
const live = postDetailFixture({ status: "PUBLISHED", published_at: "2026-12-05T00:00:00Z" });
const serve = (post = draft) =>
  vi.mocked(api.getBlogPost).mockResolvedValue({ post, site_url: "https://bright.example" });

// jsdom measures nothing; the writing surface scrolls to its cursor by these.
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects = noRects;
Range.prototype.getBoundingClientRect = () => new DOMRect();

beforeEach(() => {
  vi.clearAllMocks();
  serve();
  vi.mocked(api.updateBlogPost).mockImplementation(async (_id, input) => ({
    ok: true,
    changed: [],
    post: { ...draft, title: input.title ?? draft.title, slug: input.slug ?? draft.slug },
  }));
  vi.mocked(api.setBlogPostStatus).mockResolvedValue({ ok: true, status: "PUBLISHED", post: live });
});

describe("writing a post in the studio", () => {
  it("shows the writing, and saves only once something changed", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioPostEditor postId="p1" />);
    const title = await screen.findByLabelText(B.title);
    expect(await screen.findByRole("textbox", { name: B.body })).toHaveTextContent("Start small.");
    expect(screen.getByTestId("save-post")).toBeDisabled();

    await user.type(title, " now");
    expect(screen.getByTestId("save-bar")).toHaveTextContent(S.bar.unsaved);
    await user.click(screen.getByTestId("save-post"));
    await waitFor(() => expect(screen.getByTestId("save-bar")).toHaveTextContent(OLD.alerts.saved));
    expect(api.updateBlogPost).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({ title: "Five habits now", content_html: "<p>Start small.</p>" }),
    );
    expect(screen.getByTestId("save-post")).toBeDisabled();
  });

  it("saves with the keyboard", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioPostEditor postId="p1" />);
    await user.type(await screen.findByLabelText(B.title), "!");
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(api.updateBlogPost).toHaveBeenCalledTimes(1));
  });

  it("saves what is on the screen before publishing it", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioPostEditor postId="p1" />);
    await user.type(await screen.findByLabelText(B.title), " now");
    await user.click(screen.getByTestId("publish-post"));

    await waitFor(() => expect(api.setBlogPostStatus).toHaveBeenCalledWith("p1", "PUBLISHED"));
    expect(vi.mocked(api.updateBlogPost).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(api.setBlogPostStatus).mock.invocationCallOrder[0]!,
    );
    expect(await screen.findByText(OLD.row.unpublish)).toBeInTheDocument();
  });

  it("does not publish what it could not save, and says why in plain words", async () => {
    const user = userEvent.setup();
    vi.mocked(api.updateBlogPost).mockRejectedValue(
      new ApiError(422, "The content html field is too long.", {
        errors: { content_html: ["The content html field is too long."] },
      }),
    );
    renderInStudio(<StudioPostEditor postId="p1" />);
    await user.type(await screen.findByLabelText(B.title), " now");
    await user.click(screen.getByTestId("publish-post"));

    expect(await screen.findByText(B.tooLong)).toBeInTheDocument();
    expect(api.setBlogPostStatus).not.toHaveBeenCalled();
  });

  it("asks before leaving with something unsaved, and leaves freely without", async () => {
    const user = userEvent.setup();
    renderInStudio(<StudioPostEditor postId="p1" />);
    const title = await screen.findByLabelText(B.title);
    await user.click(screen.getByRole("button", { name: B.back }));
    expect(push).toHaveBeenCalledWith("/lms/blog");
    push.mockClear();

    await user.type(title, " now");
    await user.click(screen.getByRole("button", { name: B.back }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(push).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: S.leave.confirm }));
    expect(push).toHaveBeenCalledWith("/lms/blog");
  });

  it("warns that a published post's old link stops working", async () => {
    const user = userEvent.setup();
    serve(live);
    renderInStudio(<StudioPostEditor postId="p1" />);
    const slug = await screen.findByLabelText(B.slug);
    expect(screen.queryByText(B.slugWarning)).toBeNull();
    await user.type(slug, " New");
    expect(slug).toHaveValue("five-habits-new");
    expect(screen.getByText(B.slugWarning)).toBeInTheDocument();
    expect(screen.getByTestId("post-address")).toHaveTextContent(
      "bright.example/blog/five-habits-new",
    );
  });

  it("puts a picture and a video in the text, and refuses a link that is not YouTube", async () => {
    const user = userEvent.setup();
    const refresh = vi.fn();
    vi.mocked(api.requestMediaUpload).mockResolvedValue({
      mediaAssetId: "m1",
      upload: {},
    } as unknown as Awaited<ReturnType<typeof api.requestMediaUpload>>);
    vi.mocked(api.uploadFileToTarget).mockResolvedValue(undefined as never);
    vi.mocked(api.confirmMediaUploaded).mockResolvedValue({
      status: "READY",
      size_bytes: 1,
    } as unknown as Awaited<ReturnType<typeof api.confirmMediaUploaded>>);
    URL.createObjectURL = vi.fn(() => "blob:local");
    renderInStudio(<StudioPostEditor postId="p1" />, { data: { refresh } });
    const tools = within(await screen.findByRole("toolbar", { name: B.toolbar }));

    await user.click(tools.getByRole("button", { name: OLD.editor.youtube }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText(OLD.editor.youtubeUrl), "https://example.com/x");
    await user.click(dialog.getByRole("button", { name: OLD.editor.apply }));
    expect(await dialog.findByText(OLD.editor.youtubeInvalid)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: OLD.editor.cancel }));

    await act(async () => {
      fireEvent.change(screen.getByLabelText(OLD.editor.image, { selector: "input" }), {
        target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
      });
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    await user.click(screen.getByTestId("save-post"));
    await waitFor(() => expect(api.updateBlogPost).toHaveBeenCalled());
    expect(vi.mocked(api.updateBlogPost).mock.calls[0]![1].content_html).toContain(
      'data-media-id="m1"',
    );
  });

  it("says the storage is full when a picture is refused for it", async () => {
    vi.mocked(api.requestMediaUpload).mockRejectedValue(
      new ApiError(422, "full", { code: "storage_limit_reached" }),
    );
    renderInStudio(<StudioPostEditor postId="p1" />);
    await screen.findByRole("toolbar", { name: B.toolbar });
    fireEvent.change(screen.getByLabelText(OLD.editor.image, { selector: "input" }), {
      target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
    });
    expect(await screen.findByText(enMessages.courses.media.storageFull)).toBeInTheDocument();
  });

  it("deletes after a question and goes back to the list", async () => {
    const user = userEvent.setup();
    vi.mocked(api.deleteBlogPost).mockResolvedValue({ ok: true });
    renderInStudio(<StudioPostEditor postId="p1" />);
    const manage = within(await screen.findByTestId("post-manage"));
    await user.click(manage.getByRole("button", { name: OLD.editor.delete, hidden: true }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: OLD.editor.delete }),
    );
    await waitFor(() => expect(push).toHaveBeenCalledWith("/lms/blog"));
  });

  it("tells a deleted post from a lost connection", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getBlogPost).mockRejectedValueOnce(new ApiError(404, "gone"));
    const gone = renderInStudio(<StudioPostEditor postId="p1" />);
    expect(await screen.findByText(B.notFound)).toBeInTheDocument();
    gone.unmount();

    vi.mocked(api.getBlogPost).mockRejectedValueOnce(new Error("offline"));
    renderInStudio(<StudioPostEditor postId="p1" />);
    await user.click(within(await screen.findByTestId("post-failed")).getByRole("button"));
    expect(await screen.findByLabelText(B.title)).toBeInTheDocument();
  });

  it("is only for reading without the permission to manage", async () => {
    renderInStudio(<StudioPostEditor postId="p1" />, { permissions: ["course.read"] });
    expect(await screen.findByLabelText(B.title)).toBeDisabled();
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryByTestId("save-bar")).toBeNull();
  });
});
