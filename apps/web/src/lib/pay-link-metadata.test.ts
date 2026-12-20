import { describe, expect, it } from "vitest";
import { payLinkMetadata } from "./pay-link-metadata";

describe("payLinkMetadata", () => {
  it("draws the card with the academy's name and the share picture made from its logo", () => {
    const meta = payLinkMetadata({ name: "Noor", logoUrl: "https://a.test/logo.png", shareImageUrl: "https://a.test/share.jpg" });

    expect(meta.title).toBe("Noor");
    expect(meta.openGraph).toMatchObject({ title: "Noor", images: [{ url: "https://a.test/share.jpg", width: 1200 }] });
    expect(meta.icons).toEqual({ icon: "https://a.test/logo.png" });
    expect(meta.robots).toMatchObject({ index: false });
  });

  it("shows text only for an academy with no logo, never the platform's", () => {
    const meta = payLinkMetadata({ name: "Noor", logoUrl: null, shareImageUrl: null });

    expect(meta.openGraph).not.toHaveProperty("images");
  });
});
