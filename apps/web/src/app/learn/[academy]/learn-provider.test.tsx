import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteHome } from "./home-screen";
import { LearnProvider } from "./learn-provider";
import { PREVIEW_CHANNEL } from "@/components/learn/preview-bridge";
import { learnLogin, learnMe, type LearnLook } from "@/lib/learn-api";
import { siteFixture } from "@/test/learn-site";
import enMessages from "../../../../messages/en.json";

const path = vi.hoisted(() => ({ now: "/learn/noor" }));

vi.mock("next/navigation", () => ({
  usePathname: () => path.now,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const L = enMessages.learn;

function site(look?: LearnLook) {
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <LearnProvider
        academy="noor"
        site={siteFixture({ brand: { color: "#ffd400" }, hero: { title: "Saved headline" } })}
        stats={{ courses: 0, lessons: 0, learners: 0, certificates: 0 }}
        look={look}
        academyName="Noor"
      >
        <SiteHome initialCourses={[]} />
      </LearnProvider>
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  path.now = "/learn/noor";
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("which look a site gets", () => {
  it("is the classic one unless the server says otherwise, with nothing of the new one in it", () => {
    const { container } = site();
    expect(document.querySelector(".learn-new")).toBeNull();
    expect(container.innerHTML).not.toMatch(/learn-(tint|ink|ground|brand|accent)/);
  });

  it("is the new one for a course platform, its windows included", () => {
    site("new");
    expect(document.querySelectorAll(".learn-new")).toHaveLength(1);

    fireEvent.click(screen.getAllByRole("button", { name: L.auth.signIn })[0]!);
    const dialog = screen.getByRole("dialog");
    expect(dialog.closest(".learn-new")).not.toBeNull();
    // A yellow brand: the words on its button are dark, never white.
    expect(
      (dialog.closest(".learn-new") as HTMLElement).style.getPropertyValue("--ln-on-brand"),
    ).toBe("#050507");
  });

  it("keeps the header and footer off the lesson player", () => {
    path.now = "/learn/noor/watch/one";
    site("new");
    expect(document.getElementById("site-header")).toBeNull();
    expect(document.getElementById("site-footer")).toBeNull();
    expect(document.querySelector(".learn-new")).not.toBeNull();
  });
});

describe("the site builder's live preview", () => {
  it.each(["classic", "new"] as const)("redraws the %s site from the unsaved draft", (look) => {
    window.history.replaceState(null, "", "/learn/noor?preview=1");
    vi.stubGlobal("parent", { postMessage: vi.fn() });
    site(look);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Saved headline");

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          data: {
            channel: PREVIEW_CHANNEL,
            kind: "content",
            content: siteFixture({ hero: { title: "Draft headline" }, faq: { show: false } }),
          },
        }),
      );
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Draft headline");
    expect(document.getElementById("site-faq")).toBeNull();
    for (const id of ["site-header", "site-hero", "site-footer"]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });
});

describe("a learner whose session ended", () => {
  const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  const TOKEN = "lms_token_noor";

  afterEach(() => window.localStorage.clear());

  it.each([
    ["signed_out_device_limit", L.errors.signedOutDeviceLimit],
    ["signed_out_by_trainer", L.errors.signedOutByTrainer],
  ])("is told why, with the way back in under it (%s)", async (code, words) => {
    window.localStorage.setItem(TOKEN, "1|old");
    vi.stubGlobal("fetch", vi.fn(answer(401, { code, message: "Sign in to continue." })));
    site("new");

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(words);
    expect(within(dialog).getByRole("button", { name: L.auth.signIn })).toBeInTheDocument();
    expect(window.localStorage.getItem(TOKEN)).toBeNull();
  });

  it("is not interrupted by a session that simply ran out", async () => {
    window.localStorage.setItem(TOKEN, "1|old");
    vi.stubGlobal("fetch", vi.fn(answer(401, { code: "sign_in_required", message: "Sign in." })));
    site("new");

    await waitFor(() => expect(window.localStorage.getItem(TOKEN)).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays signed in through a dropped connection", async () => {
    window.localStorage.setItem(TOKEN, "1|good");
    const fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetch);
    site("new");

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => {});
    expect(window.localStorage.getItem(TOKEN)).toBe("1|good");
  });

  it("keeps a newer sign-in when an older request comes back refused", async () => {
    window.localStorage.setItem(TOKEN, "1|old");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        window.localStorage.setItem(TOKEN, "2|new");
        return new Response(JSON.stringify({ code: "signed_out_device_limit" }), { status: 401 });
      }),
    );

    await expect(learnMe("noor")).rejects.toMatchObject({ status: 401 });
    expect(window.localStorage.getItem(TOKEN)).toBe("2|new");
  });

  it("signs in under one name per browser", async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetch);

    await learnLogin("noor", { email: "mona@site.test", password: "secret-pass" });
    await learnLogin("noor", { email: "mona@site.test", password: "secret-pass" });

    const [first, second] = fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).device_key as string);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).toBe(first);
  });
});
