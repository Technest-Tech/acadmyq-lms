import { describe, expect, it } from "vitest";
import type { CertificateChoice, CertificateReady } from "@/lib/studio-api";
import { composeCertificate } from "./compose";

const blank = { ar: "", en: "" };
const READY: CertificateReady = {
  name: "Karim Physics",
  color: "#12836a",
  logo_url: "https://cdn.test/logo.png",
  verify_url: null,
  text: {
    title: { ar: "شهادة إتمام", en: "Certificate of Completion" },
    presentation: { ar: "تُمنح إلى", en: "Awarded to" },
    body: { ar: "لإتمام دورة «{course}».", en: "For completing “{course}”." },
    signer_title: { ar: "الإدارة الأكاديمية", en: "Academic Administration" },
  },
};
const CHOICE: CertificateChoice = {
  enabled: true,
  design: 2,
  color: null,
  show_logo: false,
  logo: null,
  signature: null,
  signature2: null,
  min_quiz_average: null,
  text: {
    title: blank,
    presentation: blank,
    body: blank,
    signer_name: blank,
    signer_title: blank,
    signer2_name: blank,
    signer2_title: blank,
  },
};

/** The same cases the server's own test holds its certificate to (CertificateSettingsTest.php). */
describe("composeCertificate", () => {
  it("prints the ready words, signed by the site, where nothing was written", () => {
    const print = composeCertificate(CHOICE, READY, "Physics");
    expect(print).toMatchObject({ design: 2, logo_url: null, signature_urls: [null, null] });
    expect(print.content).toMatchObject({
      academyNameAr: "Karim Physics",
      titleAr: "شهادة إتمام",
      bodyEn: "For completing “Physics”.",
      signatoryNameEn: "Karim Physics",
      signatoryTitleAr: "الإدارة الأكاديمية",
      signatory2NameAr: "",
      accentColor: "#12836a",
      showLogo: false,
    });
  });

  it("prints a sentence in its own language, and a person's name in both", () => {
    const print = composeCertificate(
      {
        ...CHOICE,
        design: 6,
        color: "#7c3aed",
        show_logo: true,
        signature: { id: "s", url: "blob:s" },
        text: {
          ...CHOICE.text,
          title: { ar: "شهادة اجتياز", en: "" },
          body: { ar: "أتمّ دورة {course}، {course} كاملة.", en: "" },
          signer_name: { ar: "أ. كريم", en: "" },
          signer2_name: { ar: "", en: "Dr. Mona" },
        },
      },
      READY,
      "Physics",
    );
    expect(print).toMatchObject({ design: 6, logo_url: "https://cdn.test/logo.png", signature_urls: ["blob:s", null] });
    expect(print.content).toMatchObject({
      titleAr: "شهادة اجتياز",
      titleEn: "Certificate of Completion",
      bodyAr: "أتمّ دورة Physics، Physics كاملة.",
      signatoryNameAr: "أ. كريم",
      signatoryNameEn: "أ. كريم",
      // They wrote who signs and not what they are: the site's own position is not put on them.
      signatoryTitleEn: "",
      signatory2NameAr: "Dr. Mona",
      accentColor: "#7c3aed",
    });
  });
});
