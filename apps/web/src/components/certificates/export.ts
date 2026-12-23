import { CERT_HEIGHT, CERT_WIDTH } from "./kit";

/**
 * Turning a rendered certificate into a file. Everything here runs in the browser on the off-screen,
 * full-size capture node — the on-screen preview is scaled with a CSS transform and would capture
 * blurred.
 */

/** Let the fonts finish swapping and the latest render reach the DOM before a capture starts. */
export async function settleForCapture(): Promise<void> {
  await document.fonts?.ready;
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

const SCALE = 2;

export async function captureCertificate(node: HTMLElement, canvas?: HTMLCanvasElement): Promise<HTMLCanvasElement> {
  const html2canvas = (await import("html2canvas-pro")).default;
  return html2canvas(node, {
    ...(canvas && { canvas }),
    scale: SCALE,
    width: CERT_WIDTH,
    height: CERT_HEIGHT,
    windowWidth: CERT_WIDTH,
    windowHeight: CERT_HEIGHT,
    backgroundColor: "#FFFFFF",
    useCORS: true,
    logging: false,
  });
}

/**
 * {@link captureCertificate} for a course's certificate, with every line where the screen has it.
 *
 * The library takes the height of a typeface's letters for its font size, whatever the typeface. Ours
 * are not built so: Tajawal came out some 7px too low on a name, low enough for the last line of a
 * paragraph to lose its tails, and Amiri as much too high. The canvas knows the real height, so each
 * line is put back by the difference as it is drawn.
 */
export async function capturePrinted(node: HTMLElement): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CERT_WIDTH * SCALE;
  canvas.height = CERT_HEIGHT * SCALE;
  const pen = canvas.getContext("2d");
  if (pen) {
    const draw = pen.fillText.bind(pen);
    pen.fillText = (text, x, y) => {
      const assumed = Number(/([\d.]+)px/.exec(pen.font)?.[1]);
      const ascent = pen.measureText(text).fontBoundingBoxAscent;
      draw(text, x, assumed > 0 && ascent > 0 ? y - assumed + ascent : y);
    };
  }
  return captureCertificate(node, canvas);
}

/** A landscape A4 document whose page box is the certificate's own pixel box. */
export async function createCertificatePdf() {
  const { jsPDF } = await import("jspdf");
  return new jsPDF({ orientation: "landscape", unit: "px", format: [CERT_WIDTH, CERT_HEIGHT], compress: true });
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png", quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The certificate could not be encoded."))), type, quality),
  );
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking synchronously races the browser's read of the href.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function safeFileName(...parts: string[]): string {
  return (
    parts
      .map((p) => p.trim())
      .filter(Boolean)
      .join("-")
      .replace(/[^\p{L}\p{N}_-]+/gu, "_")
      .slice(0, 120) || "certificate"
  );
}

/**
 * The certificate number for the n-th certificate of a batch: the trailing number in `start` counts
 * up and keeps its zero-padding ("2026-009" → "2026-010"). A start with no digits gets "-2", "-3"…
 * after the first; an empty start numbers nothing.
 */
export function serialAt(start: string, index: number): string {
  const trimmed = start.trim();
  if (!trimmed) return "";
  const match = /^(.*?)(\d+)(\D*)$/.exec(trimmed);
  if (!match) return index === 0 ? trimmed : `${trimmed}-${index + 1}`;
  const [, head = "", digits = "", tail = ""] = match;
  return `${head}${String(Number(digits) + index).padStart(digits.length, "0")}${tail}`;
}
