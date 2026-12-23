import html2canvas from "html2canvas-pro";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureCertificate, capturePrinted } from "./export";
import { CERT_HEIGHT, CERT_WIDTH } from "./kit";

vi.mock("html2canvas-pro", () => ({ default: vi.fn() }));

/** A canvas whose typeface has letters `ascent` high, and what is written on it. */
function pen(font: string, ascent: number | undefined) {
  const drawn: [string, number, number][] = [];
  const context = {
    font,
    fillText: (text: string, x: number, y: number) => void drawn.push([text, x, y]),
    measureText: () => ({ fontBoundingBoxAscent: ascent }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  return drawn;
}

/** The library writes one line 100px down the page, taking a letter to be as high as its font size. */
const libraryWrites = () =>
  vi.mocked(html2canvas).mockImplementation(async (_, options) => {
    const canvas = options?.canvas ?? document.createElement("canvas");
    canvas.getContext("2d")!.fillText("سارة", 40, 100 + 60);
    return canvas;
  });

describe("capturing a certificate", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes a course's lines where the typeface puts them, higher or lower than the library would", async () => {
    libraryWrites();
    const low = pen("700 60px Tajawal, sans-serif", 52);
    const canvas = await capturePrinted(document.body);
    expect(low).toEqual([["سارة", 40, 152]]);
    expect([canvas.width, canvas.height]).toEqual([CERT_WIDTH * 2, CERT_HEIGHT * 2]);

    const high = pen("60px Amiri", 67);
    await capturePrinted(document.body);
    expect(high).toEqual([["سارة", 40, 167]]);
  });

  it("leaves the line alone in a browser that cannot say how high the letters are", async () => {
    libraryWrites();
    const drawn = pen("60px Amiri", undefined);
    await capturePrinted(document.body);
    expect(drawn).toEqual([["سارة", 40, 160]]);
  });

  it("captures the management system's certificates as it always did", async () => {
    libraryWrites();
    const drawn = pen("700 60px Tajawal, sans-serif", 52);
    await captureCertificate(document.body);
    expect(drawn).toEqual([["سارة", 40, 160]]);
    expect(vi.mocked(html2canvas).mock.lastCall?.[1]).not.toHaveProperty("canvas");
  });
});
