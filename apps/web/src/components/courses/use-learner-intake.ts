"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  addCourseLearner,
  ApiError,
  importCourseLearners,
  inviteCourseLearner,
  listCourses,
  previewLearnerImport,
  type CourseLearnerRow,
  type CourseRow,
  type LearnerAddStatus,
  type LearnerImportPreview,
  type LearnerImportResult,
} from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { courseError } from "./course-errors";

/**
 * Students the trainer brings in (docs/lms/v1 V1-10): one typed in, or a list from Excel / CSV. The
 * server decides which rows are good and whether they fit the plan; nothing here works that out again.
 */

const REFUSALS = {
  site_lapsed: "error.lapsed",
  learner_name_missing: "reason.name_missing",
  learner_email_missing: "reason.email_missing",
  learner_email_invalid: "reason.email_invalid",
  learner_phone_invalid: "reason.phone_invalid",
  learner_too_long: "reason.too_long",
  learner_blocked: "reason.blocked",
  invite_just_sent: "error.justSent",
  course_gone: "error.courseGone",
  import_unreadable: "error.unreadable",
  import_empty: "error.empty",
  import_no_email: "error.noEmail",
} as const;

function useIntakeError() {
  const t = useTranslations("courses.intake");
  const tCourses = useTranslations("courses");
  return (error: unknown): string => {
    const body = error instanceof ApiError ? (error.body as Record<string, unknown> | undefined) : undefined;
    const code = String(body?.code ?? "");
    if (code === "learner_limit_reached" && typeof body?.left === "number") {
      return t("error.full", { needed: Number(body.needed), left: body.left });
    }
    if (code === "import_too_long") return t("error.tooLong", { max: Number(body?.max ?? 1000) });
    if (Object.prototype.hasOwnProperty.call(REFUSALS, code)) return t(REFUSALS[code as keyof typeof REFUSALS]);
    return courseError(error, tCourses);
  };
}

/** The courses to open, and the ones picked. `courses` is null until known and when unreadable. */
export function useCoursePick() {
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    listCourses({ pageSize: 100 })
      .then((r) => alive && setCourses(r.rows))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  return {
    courses,
    failed,
    picked,
    toggle: (id: string) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id])),
  };
}

/** One student: a new one, or more courses for `learner`. */
export function useAddLearner({
  learner,
  onAdded,
}: {
  learner: Pick<CourseLearnerRow, "full_name" | "email"> | null;
  onAdded: (status: LearnerAddStatus, email: string) => void;
}) {
  const say = useIntakeError();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = learner !== null || (name.trim() !== "" && email.trim() !== "");

  async function submit(courseIds: string[]) {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const to = (learner?.email ?? email).trim();
    try {
      const { status } = await addCourseLearner({
        full_name: learner?.full_name ?? name.trim(),
        email: to,
        phone: phone.trim() || null,
        course_ids: courseIds,
      });
      onAdded(status, to);
    } catch (e) {
      setError(say(e));
      setBusy(false);
    }
  }

  return { name, setName, email, setEmail, phone, setPhone, busy, error, ready, submit };
}

/** A list from a file: read it, look at it, then save it. */
export function useLearnerImport({ onImported }: { onImported: () => void }) {
  const t = useTranslations("courses");
  const say = useIntakeError();
  const locale = useLocale();
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<LearnerImportPreview | null>(null);
  const [result, setResult] = useState<LearnerImportResult | null>(null);
  const [busy, setBusy] = useState<"reading" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function read(file: File) {
    if (busy !== null) return;
    setBusy("reading");
    setError(null);
    setPreview(null);
    setFileName(file.name);
    try {
      setPreview(await previewLearnerImport(file));
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(null);
    }
  }

  async function save(courseIds: string[]) {
    if (busy !== null || preview === null) return;
    setBusy("saving");
    setError(null);
    try {
      const rows = preview.rows
        .filter((r) => r.state === "new" || r.state === "existing")
        .map(({ line, full_name, email, phone }) => ({ line, full_name, email, phone }));
      setResult(await importCourseLearners({ rows, course_ids: courseIds }));
      onImported();
    } catch (e) {
      setError(say(e));
    } finally {
      setBusy(null);
    }
  }

  /** An empty sheet with the headings the reader looks for. */
  async function template() {
    try {
      await exportRowsToExcel<never>({
        fileName: "learners-template",
        sheetName: t("learners.title"),
        rightToLeft: locale === "ar",
        rows: [],
        columns: [t("learners.column.name"), t("learners.column.email"), t("sales.col.phone")].map((header) => ({
          header,
          value: () => null,
          width: 30,
        })),
      });
    } catch (e) {
      setError(say(e));
    }
  }

  return {
    fileName,
    preview,
    result,
    busy,
    error,
    read,
    save,
    template,
    /** Is there anything a save would do, with this many courses picked? */
    worth: (courses: number) =>
      preview !== null && preview.fits && (preview.counts.new > 0 || (preview.counts.existing > 0 && courses > 0)),
  };
}

/** Send one student the link to choose a password. Starts over when another student is shown. */
export function useLearnerInvite(learnerId: string | null) {
  const say = useIntakeError();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setState("idle");
    setError(null);
  }, [learnerId]);

  async function send() {
    if (learnerId === null || state === "sending") return;
    setState("sending");
    setError(null);
    try {
      await inviteCourseLearner(learnerId);
      setState("sent");
    } catch (e) {
      setError(say(e));
      setState("idle");
    }
  }

  return { state, error, send };
}
