import QRCode from "qrcode";
import type { QrCode } from "./kit";

/** Light modules a camera needs around the code. */
const MARGIN = 3;

/** `text` as a QR code the kit can draw. Kept out of the kit, so only pages that print one load it. */
export function qrOf(text: string): QrCode {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  let path = "";
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (!modules.get(y, x)) continue;
      const start = x;
      while (x + 1 < modules.size && modules.get(y, x + 1)) x++;
      path += `M${start + MARGIN} ${y + MARGIN}h${x - start + 1}v1h-${x - start + 1}z`;
    }
  }
  return { path, size: modules.size + MARGIN * 2 };
}
