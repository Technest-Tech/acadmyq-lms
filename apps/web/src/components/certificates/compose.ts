import type { CertificateContent } from "@/lib/api";
import type { CertificatePrint } from "@/lib/learn-api";
import type { CertificateChoice, CertificateReady, CertificateTextField } from "@/lib/studio-api";
import type { CertLang } from "./kit";

/** Stands for the course's name in what the trainer writes. */
export const COURSE_TOKEN = "{course}";

/**
 * What a choice prints for one course, while the trainer is still typing it. The certificate a learner
 * gets is put together by the server, by the same rules (`App\Support\Lms\CertificateSettings::print`):
 * a sentence left empty in a language is the ready one in that language, and a name written in one
 * language is printed as it is in both.
 */
export function composeCertificate(choice: CertificateChoice, ready: CertificateReady, courseTitle: string): CertificatePrint {
  const written = (field: CertificateTextField, lang: CertLang) => choice.text[field][lang].trim();
  const words = (lang: CertLang) => {
    const other = lang === "ar" ? "en" : "ar";
    const sentence = (field: CertificateTextField) =>
      (written(field, lang) || ready.text[field]?.[lang] || "").replaceAll(COURSE_TOKEN, courseTitle);
    const person = (field: CertificateTextField) => written(field, lang) || written(field, other);
    const signer = person("signer_name");
    return {
      title: sentence("title"),
      presentation: sentence("presentation"),
      body: sentence("body"),
      signatoryName: signer || ready.name,
      // The trainer signs themselves: the ready position is the site's, not theirs.
      signatoryTitle: person("signer_title") || (signer ? "" : (ready.text.signer_title?.[lang] ?? "")),
      signatory2Name: person("signer2_name"),
      signatory2Title: person("signer2_title"),
    };
  };
  const ar = words("ar");
  const en = words("en");
  const content: CertificateContent = {
    academyNameAr: ready.name,
    academyNameEn: ready.name,
    titleAr: ar.title,
    titleEn: en.title,
    presentationAr: ar.presentation,
    presentationEn: en.presentation,
    bodyAr: ar.body,
    bodyEn: en.body,
    signatoryNameAr: ar.signatoryName,
    signatoryNameEn: en.signatoryName,
    signatoryTitleAr: ar.signatoryTitle,
    signatoryTitleEn: en.signatoryTitle,
    signatory2NameAr: ar.signatory2Name,
    signatory2NameEn: en.signatory2Name,
    signatory2TitleAr: ar.signatory2Title,
    signatory2TitleEn: en.signatory2Title,
    accentColor: choice.color ?? ready.color,
    showLogo: choice.show_logo,
  };
  return {
    design: choice.design,
    content,
    logo_url: choice.show_logo ? (choice.logo?.url ?? ready.logo_url) : null,
    signature_urls: [choice.signature?.url ?? null, choice.signature2?.url ?? null],
  };
}
