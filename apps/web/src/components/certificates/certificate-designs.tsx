import type { ComponentType } from "react";
import { DiwanCertificate, LaylCertificate } from "./designs/classic";
import { AndalusCertificate, MihrabCertificate, NoorCertificate } from "./designs/heritage";
import { BustanCertificate, NujoomCertificate } from "./designs/kids";
import { ManaraCertificate, SafaCertificate } from "./designs/modern";
import { IbdaaCertificate, ItmamCertificate, WathiqaCertificate } from "./designs/open";
import { AamalCertificate, LughatCertificate, TaqniyaCertificate } from "./designs/subjects";
import type { CertificateRenderProps } from "./kit";

export { CERT_HEIGHT, CERT_WIDTH, type CertificateRenderProps, type CertLang } from "./kit";

/**
 * The certificate design catalogue.
 *
 * `number` is what an academy's saved template row points at, so it is permanent: a new design takes
 * the next number, and the API must list it too: `CertificateTemplateController::DESIGNS` for the
 * academies, `CertificateSettings::DESIGNS` for the courses. The designs themselves live in `designs/`, grouped by family; the shared drawing kit is `kit.tsx`.
 */

export type DesignCategory = "heritage" | "classic" | "modern" | "kids";

/** Who is offered a design: everyone, or the course platforms alone. */
export type DesignAudience = "all" | "courses";

export interface CertificateDesign {
  number: number;
  /** Stable handle for translations (`certificates.designs.<key>`) and tests. */
  key: string;
  category: DesignCategory;
  audience: DesignAudience;
  /** Whether the accent prints on a dark ground — decides which swatches the editor offers. */
  ground: "light" | "dark";
  component: ComponentType<CertificateRenderProps>;
}

export const CERTIFICATE_DESIGNS: readonly CertificateDesign[] = [
  { number: 1, key: "noor", category: "heritage", audience: "all", ground: "dark", component: NoorCertificate },
  { number: 2, key: "andalus", category: "heritage", audience: "all", ground: "light", component: AndalusCertificate },
  { number: 3, key: "mihrab", category: "heritage", audience: "all", ground: "light", component: MihrabCertificate },
  { number: 4, key: "diwan", category: "classic", audience: "all", ground: "light", component: DiwanCertificate },
  { number: 5, key: "layl", category: "classic", audience: "all", ground: "dark", component: LaylCertificate },
  { number: 6, key: "safa", category: "modern", audience: "all", ground: "light", component: SafaCertificate },
  { number: 7, key: "manara", category: "modern", audience: "all", ground: "light", component: ManaraCertificate },
  { number: 8, key: "bustan", category: "kids", audience: "all", ground: "light", component: BustanCertificate },
  { number: 9, key: "nujoom", category: "kids", audience: "all", ground: "dark", component: NujoomCertificate },
  { number: 10, key: "aamal", category: "modern", audience: "courses", ground: "light", component: AamalCertificate },
  { number: 11, key: "taqniya", category: "modern", audience: "courses", ground: "dark", component: TaqniyaCertificate },
  { number: 12, key: "ibdaa", category: "modern", audience: "courses", ground: "light", component: IbdaaCertificate },
  { number: 13, key: "wathiqa", category: "classic", audience: "courses", ground: "light", component: WathiqaCertificate },
  { number: 14, key: "itmam", category: "modern", audience: "courses", ground: "light", component: ItmamCertificate },
  { number: 15, key: "lughat", category: "modern", audience: "courses", ground: "light", component: LughatCertificate },
];

/** What the management system offers its academies. */
export const ACADEMY_DESIGNS = CERTIFICATE_DESIGNS.filter((design) => design.audience === "all");

export const DESIGN_CATEGORIES: readonly DesignCategory[] = ["heritage", "classic", "modern", "kids"];

export function designByNumber(number: number): CertificateDesign {
  return CERTIFICATE_DESIGNS.find((d) => d.number === number) ?? (CERTIFICATE_DESIGNS[0] as CertificateDesign);
}

/** Render the design matching a template number. */
export function CertificatePreview({
  templateNumber,
  ...props
}: CertificateRenderProps & { templateNumber: number }) {
  const Design = designByNumber(templateNumber).component;
  return <Design {...props} />;
}
