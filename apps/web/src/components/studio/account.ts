import type { Session } from "@/lib/api";

/**
 * Who works in the studio: an account whose plan carries `lms.only`, the capability a course
 * platform holds and a school never does (App\Support\FeatureCatalog). Nothing else decides it,
 * neither the role nor the route, so:
 *
 *  - a trainer and every login they hand to their staff get the studio;
 *  - a Super Admin who ENTERED a course platform gets it too: the session then carries that
 *    academy's capabilities, and entering shows an academy as its owner sees it;
 *  - a school, a centre, a video-only academy, a school that also sells courses (`lms` without
 *    `lms.only`) and the platform Super Admin's own panel (`capabilities === null`) do not.
 */
export function isStudioAccount(session: Pick<Session, "capabilities"> | null | undefined): boolean {
  return session?.capabilities?.includes("lms.only") ?? false;
}
