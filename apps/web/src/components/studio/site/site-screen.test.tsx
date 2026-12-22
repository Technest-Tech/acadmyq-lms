import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LmsSiteScreen } from "@/app/(app)/lms/site/screen";
import { AuthContext } from "@/components/auth-provider";
import { ToastProvider } from "@/components/ui/toast";
import type { LearnSiteContent } from "@/lib/learn-api";
import { authValue, makeSession } from "@/test/auth";
import en from "../../../../messages/en.json";
import { STUDIO_CAPABILITIES, TRAINER_PERMISSIONS } from "../testing";
import { blankContent, fullContent, profileFixture } from "./testing";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/lms/site" }));
vi.mock("@/lib/api", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/api")>()),
  getLmsSiteProfile: vi.fn(),
  saveLmsSiteProfile: vi.fn(),
}));

import * as api from "@/lib/api";

const L = en.lms.site;
const S = en.studio.site;
const ELSEWHERE = "/lms/courses";

function open({ permissions = TRAINER_PERMISSIONS, capabilities = STUDIO_CAPABILITIES } = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ToastProvider>
        <AuthContext.Provider value={authValue(makeSession("ACADEMY_OWNER", { permissions, capabilities }))}>
          <a href={ELSEWHERE}>Courses link</a>
          <LmsSiteScreen />
        </AuthContext.Provider>
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

const serve = (content: LearnSiteContent, overrides = {}) =>
  vi.mocked(api.getLmsSiteProfile).mockResolvedValue(profileFixture(content, overrides));
const sent = () => vi.mocked(api.saveLmsSiteProfile).mock.calls.at(-1)?.[0];
const card = () => screen.getByTestId("site-card");
/** Through the label itself: `findByLabelText` takes a second per lookup on a page this long. */
const control = (label: HTMLElement) => (label as HTMLLabelElement).control!;
const nameField = async () => control(await screen.findByText(L.f.name, { selector: "label" }));

beforeEach(() => {
  vi.clearAllMocks();
  serve(blankContent());
  vi.mocked(api.saveLmsSiteProfile).mockImplementation(async (content) => profileFixture(content));
});

describe("/lms/site, by account", () => {
  it("draws the studio's page for a course platform, and the builder a school always had for a school", async () => {
    const studio = open();
    expect(await screen.findByTestId("studio-site")).toBeInTheDocument();
    studio.unmount();

    open({ capabilities: ["invoicing", "payroll", "lms"] });
    expect(await screen.findByRole("button", { name: L.blocks.brand.title })).toBeInTheDocument();
    expect(screen.queryByTestId("studio-site")).toBeNull();
  });
});

describe("the live preview", () => {
  it("shows the name, the colour, the logo, the headline and the line under it as they are typed", async () => {
    const user = userEvent.setup();
    open();
    await user.clear(await nameField());
    await user.type(await nameField(), "Omar Lens");
    expect(within(card()).getByText("Omar Lens", { selector: "strong" })).toBeInTheDocument();
    // Nothing written yet: the ready headline the site itself shows, with the name just typed.
    expect(card()).toHaveTextContent("Learn with Omar Lens");

    await user.type(within(screen.getByTestId("site-words")).getByLabelText(L.f.headline), "Shoot at night");
    expect(card()).toHaveTextContent("Shoot at night");
    expect(card()).not.toHaveTextContent("Learn with Omar Lens");
    await user.type(screen.getByLabelText(S.words.line), "With one lens");
    expect(card()).toHaveTextContent("With one lens");

    await user.click(screen.getByRole("button", { name: S.color.names["7c3aed"] }));
    expect(card()).toHaveStyle({ "--brand": "#7c3aed" });

    fireEvent.change(screen.getByLabelText(L.f.logo), { target: { value: "https://cdn.example/me.png" } });
    expect(within(card()).getByRole("img", { name: L.f.logo })).toHaveAttribute("src", "https://cdn.example/me.png");
    expect(api.saveLmsSiteProfile).not.toHaveBeenCalled();
  });

  it("lays the banner out as the site does, and shows the ready photo until there is one", async () => {
    const styled = (hero_style: "gradient" | "image" | "plain", image_url: string) => {
      const content = blankContent("Noor");
      serve({ ...content, brand: { ...content.brand, hero_style }, hero: { ...content.hero, image_url } });
    };
    const cases = [
      ["gradient", "", "beside"],
      ["plain", "", "plain"],
      ["image", "", "photo"],
      ["image", "https://cdn.example/me.png", "photo"],
      ["gradient", "https://cdn.example/me.png", "beside"],
    ] as const;
    for (const [style, image, banner] of cases) {
      styled(style, image);
      const view = open();
      expect(await screen.findByTestId("site-card")).toHaveAttribute("data-banner", banner);
      // Their photo, or the ready one the site opens with until they have one.
      const shown = [...screen.getByTestId("site-card").querySelectorAll("img")].map((img) => img.getAttribute("src"));
      expect(shown).toContain(image || "/learn/hero-learning.webp");
      view.unmount();
    }
  });

  it("shows the academy's own name while the site has none, and the real address to copy and open", async () => {
    serve(blankContent(""));
    open();
    expect(await screen.findByTestId("site-card")).toHaveTextContent("Academy name");
    const address = screen.getByTestId("site-address");
    expect(address).toHaveTextContent("bright.acadmyq.com");
    expect(within(address).getByRole("link", { name: en.studio.overview.site.open })).toHaveAttribute("href", "https://bright.acadmyq.com");
    expect(within(address).getByRole("button", { name: en.studio.overview.site.copy })).toBeEnabled();
  });

  it("opens the whole site on the unsaved draft, and offers no preview while there is no address", async () => {
    const user = userEvent.setup();
    const first = open();
    await user.click(await screen.findByRole("button", { name: S.preview.full }));
    expect(within(screen.getByRole("dialog")).getByTitle(L.builder.preview)).toHaveAttribute("src", "/learn/bright?preview=1");
    first.unmount();

    serve(blankContent(), { site: { subdomain: null, url: null, root_domain: null, configured: false } });
    open();
    expect(await screen.findByText(en.studio.overview.site.none)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: S.preview.full })).toBeNull();
  });
});

describe("colour and pictures", () => {
  it("opens a new trainer's site on the colour it was given, and never says it is set up or live", async () => {
    serve(blankContent("Noor", "#2918bc"));
    open();
    expect(await screen.findByRole("button", { name: S.color.names["2918bc"] })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(L.builder.published)).toBeNull();
    expect(screen.queryByText(L.builder.saved)).toBeNull();
  });

  it("takes a colour code only when it is whole", async () => {
    const user = userEvent.setup();
    open();
    const code = await screen.findByLabelText(S.color.code);
    await user.clear(code);
    await user.type(code, "#AB12");
    expect(card()).toHaveStyle({ "--brand": "#12836a" });
    await user.type(code, "cd");
    expect(card()).toHaveStyle({ "--brand": "#ab12cd" });
    await user.clear(code);
    await user.tab();
    expect(code).toHaveValue("#ab12cd");
  });

  it("says a link will not be kept before the server drops it", async () => {
    open();
    fireEvent.change(await screen.findByLabelText(S.words.image), { target: { value: "photo.png" } });
    expect(screen.getByText(S.image.notALink)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(S.words.image), { target: { value: "https://cdn.example/photo.png" } });
    expect(screen.queryByText(S.image.notALink)).toBeNull();
  });
});

describe("saving", () => {
  it("sends the same document the school's builder sends, with only the edited field changed", async () => {
    const user = userEvent.setup();
    serve(fullContent());
    const studio = open();
    await user.type(await nameField(), " 2");
    await user.click(screen.getByTestId("save-site"));
    await waitFor(() => expect(api.saveLmsSiteProfile).toHaveBeenCalledTimes(1));
    const fromStudio = sent();
    studio.unmount();

    open({ capabilities: ["lms"] });
    await user.click(await screen.findByRole("button", { name: L.blocks.brand.title }));
    await user.type(screen.getByDisplayValue("Bright Studio"), " 2");
    await user.click(screen.getByRole("button", { name: L.save }));
    await waitFor(() => expect(api.saveLmsSiteProfile).toHaveBeenCalledTimes(2));

    const expected = fullContent();
    expected.brand.name = "Bright Studio 2";
    expect(fromStudio).toEqual(expected);
    expect(fromStudio).toEqual(sent());
  });

  it("has a control for every text of the site, and writes each one back where it came from", async () => {
    const user = userEvent.setup();
    serve(fullContent());
    open();
    await nameField();
    for (const box of screen.getAllByRole<HTMLInputElement>("textbox")) {
      if (box.getAttribute("aria-label") === S.color.code) continue;
      fireEvent.change(box, { target: { value: `${box.value}~` } });
    }
    await user.click(screen.getByTestId("save-site"));
    await waitFor(() => expect(api.saveLmsSiteProfile).toHaveBeenCalled());

    // Choices, not texts: they come back as they were.
    const choices = new Set(["color", "hero_style", "primary_cta", "icon"]);
    const marked = (node: unknown, key = ""): unknown =>
      typeof node === "string"
        ? choices.has(key) ? node : `${node}~`
        : Array.isArray(node)
          ? node.map((item) => marked(item))
          : node !== null && typeof node === "object"
            ? Object.fromEntries(Object.entries(node).map(([k, v]) => [k, marked(v, k)]))
            : node;
    expect(sent()).toEqual(marked(fullContent()));
  });

  it("keeps every choice too: styles, icons, stars, the menu's pages and what is hidden", async () => {
    serve(fullContent());
    open();
    await nameField();
    const pick = (label: string, value: string) =>
      fireEvent.change(control(screen.getByText(label, { selector: "label" })), { target: { value } });
    pick(L.f.heroStyle, "plain");
    pick(L.f.primaryCta, "booking");
    pick(L.f.icon, "book");
    pick(L.f.rating, "2");
    fireEvent.click(screen.getByLabelText(L.f.pageFaq));
    fireEvent.click(within(screen.getByTestId("site-panel-testimonials")).getByLabelText(S.show));
    fireEvent.click(screen.getByTestId("save-site"));
    await waitFor(() => expect(api.saveLmsSiteProfile).toHaveBeenCalled());

    const expected = fullContent();
    expected.brand.hero_style = "plain";
    expected.hero.primary_cta = "booking";
    expected.features.items[0]!.icon = "book";
    expected.testimonials.items[0]!.rating = 2;
    expected.testimonials.show = false;
    expected.pages.faq = true;
    expect(sent()).toEqual(expected);
  });

  it("adds, moves and removes the items of a section", async () => {
    const user = userEvent.setup();
    serve(fullContent());
    open();
    await nameField();
    const steps = within(screen.getByTestId("site-panel-steps"));
    await user.click(steps.getByRole("button", { name: "Move Pay up" }));
    await user.click(steps.getByRole("button", { name: "Delete Pick" }));
    await user.click(steps.getByRole("button", { name: L.add.step }));
    await user.click(screen.getByTestId("save-site"));
    await waitFor(() => expect(api.saveLmsSiteProfile).toHaveBeenCalled());
    expect(sent()?.steps.items).toEqual([{ title: "Pay", body: "Send the money" }, { title: "", body: "" }]);
  });

  it("keeps what was typed when a save fails, and what is typed while one is on its way", async () => {
    const user = userEvent.setup();
    vi.mocked(api.saveLmsSiteProfile).mockRejectedValueOnce(new Error("The server is resting."));
    open();
    await user.type(await nameField(), " A");
    await user.click(screen.getByTestId("save-site"));
    expect(await screen.findByText("The server is resting.")).toBeInTheDocument();
    expect(await nameField()).toHaveValue("Noor A");

    let land: () => void = () => {};
    vi.mocked(api.saveLmsSiteProfile).mockImplementationOnce(
      (content) => new Promise((resolve) => (land = () => resolve(profileFixture(content)))),
    );
    await user.click(screen.getByTestId("save-site"));
    await user.type(await nameField(), "B");
    land();
    await waitFor(() => expect(screen.getByTestId("save-site")).toBeEnabled());
    expect(await nameField()).toHaveValue("Noor AB");
    expect(screen.getByText(L.unsaved)).toBeInTheDocument();
  });
});

describe("unsaved edits", () => {
  it("survive opening and closing the panels below", async () => {
    const user = userEvent.setup();
    open();
    await user.type(await nameField(), " Lens");
    const faq = screen.getByTestId("site-panel-faq");
    expect(faq).not.toHaveAttribute("open");
    await user.click(within(faq).getByText(L.blocks.faq.title));
    expect(faq).toHaveAttribute("open");
    await user.type(within(faq).getByLabelText(L.f.heading), "Asked");
    await user.click(within(faq).getByText(L.blocks.faq.title));
    await user.click(within(screen.getByTestId("site-panel-seo")).getByText(L.blocks.seo.title));

    expect(await nameField()).toHaveValue("Noor Lens");
    expect(within(faq).getByLabelText(L.f.heading)).toHaveValue("Asked");
    expect(screen.getByText(L.unsaved)).toBeInTheDocument();
    // Undo takes all of it back, and only when asked.
    await user.click(screen.getByRole("button", { name: L.discard }));
    expect(await nameField()).toHaveValue("Noor");
    expect(within(faq).getByLabelText(L.f.heading)).toHaveValue("");
  });

  it("ask before they are left behind, inside the panel and when the tab closes", async () => {
    const user = userEvent.setup();
    open();
    await nameField();
    const closing = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(closing()).toBe(false);

    await user.type(await nameField(), " Lens");
    expect(closing()).toBe(true);
    await user.click(screen.getByRole("link", { name: "Courses link" }));
    const question = screen.getByRole("dialog", { name: en.studio.courses.leave.title });
    expect(push).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: en.courses.form.cancel }));
    expect(await nameField()).toHaveValue("Noor Lens");

    await user.click(screen.getByRole("link", { name: "Courses link" }));
    await user.click(screen.getByTestId("confirm-action"));
    expect(push).toHaveBeenCalledWith("/lms/courses");
  });
});

describe("what a login may do", () => {
  it("lets someone without course.manage read the page and change nothing", async () => {
    serve(fullContent());
    open({ permissions: ["course.read"] });
    expect(await screen.findByText(L.readOnly)).toBeInTheDocument();
    expect(screen.queryByTestId("save-site")).toBeNull();
    for (const box of screen.getAllByRole("textbox")) expect(box).toBeDisabled();
    for (const toggle of screen.getAllByRole("switch")) expect(toggle).toBeDisabled();
    expect(screen.getByRole("button", { name: en.studio.overview.site.copy })).toBeEnabled();
  });

  it("asks the server nothing for someone who may not see the site", () => {
    open({ permissions: ["course_order.read"] });
    expect(screen.getByText(L.noAccess)).toBeInTheDocument();
    expect(api.getLmsSiteProfile).not.toHaveBeenCalled();
  });

  it("says the site did not load and tries again", async () => {
    const user = userEvent.setup();
    vi.mocked(api.getLmsSiteProfile).mockRejectedValueOnce(new Error("offline"));
    open();
    expect(await screen.findByTestId("site-failed")).toHaveTextContent(S.failed);
    await user.click(screen.getByRole("button", { name: en.studio.courses.retry }));
    expect(await nameField()).toHaveValue("Noor");
  });
});
