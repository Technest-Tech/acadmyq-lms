"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { certificateDate } from "@/components/learn/use-certificate";
import { ApiError } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import {
  issueCertificate,
  listAllCertificates,
  listCertificateCandidates,
  listCertificates,
  renameCertificate,
  restoreCertificate,
  revokeCertificate,
  type CertificateCandidate,
  type CertificatePage,
  type CertificateRow,
  type CertificateStatus,
} from "@/lib/studio-api";

/**
 * The certificates of a course site that were issued (docs/lms/v1 V1-11): the list and its filters,
 * a file of it, one given by hand, and what is done to one. The server finds, counts and decides.
 */

/** The longest a corrected name and a reason may be (Services/Lms/Certificates). */
export const CERTIFICATE_NAME_LENGTH = 120;
export const CERTIFICATE_REASON_LENGTH = 300;

/** How many certificates one PDF holds (CertificateRegister::PAGE). */
export const CERTIFICATES_IN_A_FILE = 50;

/** How long after the last key the list is searched. */
const SEARCH_WAIT = 300;

export type CertificateTab = "all" | CertificateStatus;

/** What was typed, once the typing stops. */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value.trim());
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value.trim()), SEARCH_WAIT);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function useCertificates({ enabled }: { enabled: boolean }) {
  const t = useTranslations("studio.certificates.register");
  const locale = useLocale();
  const [search, setSearch] = useState("");
  const sought = useSettled(search);
  const [courseId, setCourseId] = useState("");
  const [tab, setTab] = useState<CertificateTab>("all");
  const [page, setPage] = useState<CertificatePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  /** Each reading has a number: an answer to an older one is dropped. */
  const reading = useRef(0);

  const status = tab === "all" ? undefined : tab;

  useEffect(() => {
    if (!enabled) return;
    const mine = ++reading.current;
    setLoading(true);
    listCertificates({ search: sought, course_id: courseId, status })
      .then((next) => {
        if (mine !== reading.current) return;
        setPage(next);
        setFailed(false);
        // What was picked and is no longer listed must not be printed out of sight.
        const there = new Set(next.certificates.filter((row) => row.status === "VALID").map((row) => row.id));
        setPicked((now) => now.filter((id) => there.has(id)));
      })
      .catch(() => {
        if (mine === reading.current) setFailed(true);
      })
      .finally(() => {
        if (mine === reading.current) setLoading(false);
      });
  }, [enabled, sought, courseId, status, token]);

  const refresh = useCallback(() => setToken((n) => n + 1), []);

  /** The next page, under the ones that are shown. */
  async function more() {
    if (page === null || busy) return;
    const mine = reading.current;
    setBusy(true);
    try {
      const next = await listCertificates({ search: sought, course_id: courseId, status, offset: page.certificates.length });
      if (mine !== reading.current) return;
      setPage({ ...next, certificates: [...page.certificates, ...next.certificates] });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  /** Everything the filters find, not the page alone, as an Excel file. True when it was made. */
  async function exportRows(): Promise<boolean> {
    setBusy(true);
    try {
      const { certificates } = await listAllCertificates({ search: sought, course_id: courseId, status });
      await exportRowsToExcel<CertificateRow>({
        fileName: `certificates-${new Date().toISOString().slice(0, 10)}`,
        sheetName: t("title"),
        rows: certificates,
        rightToLeft: locale === "ar",
        columns: [
          { header: t("column.serial"), value: (r) => r.serial, width: 20 },
          { header: t("column.learner"), value: (r) => r.learner_name, width: 28 },
          { header: t("column.email"), value: (r) => r.learner_email, width: 30 },
          { header: t("column.course"), value: (r) => r.course_title, width: 34 },
          { header: t("column.issued"), value: (r) => certificateDate(r.issued_on, locale), width: 18 },
          { header: t("column.status"), value: (r) => t(`status.${r.status}`), width: 12 },
          { header: t("column.revoked"), value: (r) => (r.revoked_on === null ? "" : certificateDate(r.revoked_on, locale)), width: 18 },
          { header: t("column.reason"), value: (r) => r.revoked_reason, width: 34 },
          { header: t("column.link"), value: (r) => r.verify_url, width: 48 },
        ],
      });
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  const rows = page?.certificates ?? [];
  const printable = rows.filter((row) => row.status === "VALID").slice(0, CERTIFICATES_IN_A_FILE);

  return {
    rows,
    /** Every certificate the filters find. */
    total: page?.total ?? 0,
    counts: page?.counts ?? { all: 0, valid: 0, revoked: 0 },
    courses: page?.courses ?? [],
    /** Nothing was ever read: the list has nothing to show under the wait or the failure. */
    unread: page === null,
    loading,
    failed,
    busy,
    search,
    setSearch,
    courseId,
    setCourseId,
    tab,
    setTab,
    /** The search or the course hides something; a tab alone does not. */
    narrowed: sought !== "" || courseId !== "",
    clear: () => {
      setSearch("");
      setCourseId("");
      setTab("all");
    },
    refresh,
    more,
    exportRows,
    picked,
    /** One file holds no more. */
    pickedFull: picked.length >= CERTIFICATES_IN_A_FILE,
    pick: (id: string, on: boolean) => setPicked((now) => (on ? [...now.filter((x) => x !== id), id] : now.filter((x) => x !== id))),
    allPicked: printable.length > 0 && printable.every((row) => picked.includes(row.id)),
    pickAll: (on: boolean) => setPicked(on ? printable.map((row) => row.id) : []),
  };
}

const REFUSALS = ["certificate_exists", "certificate_revoked", "not_enrolled"] as const;

/** Why the server would not, in the trainer's words. */
function useRefusal() {
  const t = useTranslations("studio.certificates.register");
  return (error: unknown): string => {
    const code = error instanceof ApiError ? (error.body as { code?: string } | undefined)?.code : undefined;
    const known = REFUSALS.find((one) => one === code);
    return known === undefined ? t("actionFailed") : t(`refused.${known}`);
  };
}

/** What the trainer does to one certificate. Each resolves to the certificate as it is now, or null. */
export function useCertificateActions() {
  const why = useRefusal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(act: () => Promise<{ certificate: CertificateRow }>): Promise<CertificateRow | null> {
    setBusy(true);
    setError(null);
    try {
      return (await act()).certificate;
    } catch (e) {
      setError(why(e));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    dismiss: () => setError(null),
    rename: (id: string, name: string) => run(() => renameCertificate(id, name.trim())),
    revoke: (id: string, reason: string) => run(() => revokeCertificate(id, reason.trim())),
    restore: (id: string) => run(() => restoreCertificate(id)),
    issue: (learnerId: string, courseId: string) => run(() => issueCertificate(learnerId, courseId)),
  };
}

/** Who could be given the certificate of a course: the first fifty the search finds. Null while they are read. */
export function useCertificateCandidates(courseId: string) {
  const [search, setSearch] = useState("");
  const sought = useSettled(search);
  const [learners, setLearners] = useState<CertificateCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [token, setToken] = useState(0);

  useEffect(() => {
    if (courseId === "") return;
    let current = true;
    setLearners(null);
    setFailed(false);
    listCertificateCandidates(courseId, sought)
      .then((answer) => current && setLearners(answer.learners))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [courseId, sought, token]);

  return { learners, failed, search, setSearch, searching: sought !== "", retry: () => setToken((n) => n + 1) };
}
