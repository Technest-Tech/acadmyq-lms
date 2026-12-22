import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SiteHome } from "./home-screen";
import { LearnProvider } from "./learn-provider";
import { PREVIEW_CHANNEL } from "@/components/learn/preview-bridge";
import type { LearnLook } from "@/lib/learn-api";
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
