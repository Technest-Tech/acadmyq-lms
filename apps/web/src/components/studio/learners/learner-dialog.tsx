"use client";

import { Ban, LogOut, Plus, Send, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { useLearnerAccess, type BlockResult } from "@/components/courses/use-course-learners";
import { useLearnerInvite } from "@/components/courses/use-learner-intake";
import { quizName } from "@/components/courses/use-quizzes";
import type { CourseLearnerRow, LearnerDevice, LearnerQuiz } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioMeter, StudioNote, StudioSkeleton } from "../feedback";
import { StudioQuizPaper } from "../quizzes/paper-dialog";

/**
 * One learner: how to reach them, the courses and books they hold with how far they got, and what
 * the person looking may change. Taking a course back or returning it acts at once (either can be
 * undone with the same button); a block asks first, because it closes the whole account.
 *
 * Without `access_code.manage`, the server's own rule for all of it, there is nothing to press.
 */
export function LearnerDialog({
  row,
  onClose,
  toggleBlock,
  onChanged,
  onGive,
}: {
  /** The learner to show; `null` keeps the dialog closed. */
  row: CourseLearnerRow | null;
  onClose: () => void;
  toggleBlock: (learner: Pick<CourseLearnerRow, "id" | "status">) => Promise<BlockResult>;
  /** After a course or a book was taken back or returned: re-read the lists. */
  onChanged: () => void;
  /** Open more courses for them. */
  onGive: (learner: CourseLearnerRow) => void;
}) {
  const t = useTranslations("studio");
  const tLearners = useTranslations("courses.learners");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const canManage = can("access_code.manage");

  const id = row?.id ?? null;
  const access = useLearnerAccess(id, { onChanged });
  const { learner, enrollments, products, quizzes } = access;
  const invite = useLearnerInvite(id);
  const [asking, setAsking] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [blockError, setBlockError] = useState<string | null>(null);
  /** The paper being read. It takes this window's place, and gives it back when it closes. */
  const [paper, setPaper] = useState<{ attemptId: string; name: string } | null>(null);

  useEffect(() => {
    setAsking(false);
    setBlockError(null);
    setPaper(null);
  }, [id]);

  const busy = access.busy || blocking;
  const day = (iso: string) => new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium" }).format(new Date(iso));

  async function flip() {
    if (row === null) return;
    setBlocking(true);
    setBlockError(null);
    const result = await toggleBlock(row);
    setBlocking(false);
    setBlockError(result.error);
    setAsking(false);
  }

  const footer =
    !canManage || row === null ? undefined : asking ? (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        <StudioButton kind="quiet" disabled={busy} onClick={() => setAsking(false)}>
          {tSales("back")}
        </StudioButton>
        <StudioButton kind="danger" icon={Ban} disabled={busy} onClick={() => void flip()} data-testid="studio-learner-confirm-block">
          {t("learners.confirmBlock")}
        </StudioButton>
      </div>
    ) : (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        {row.status === "ACTIVE" ? (
          <StudioButton kind="danger" icon={Ban} disabled={busy} onClick={() => setAsking(true)} data-testid="studio-learner-block">
            {tLearners("block")}
          </StudioButton>
        ) : (
          <StudioButton kind="primary" icon={ShieldCheck} disabled={busy} onClick={() => void flip()} data-testid="studio-learner-unblock">
            {tLearners("unblock")}
          </StudioButton>
        )}
      </div>
    );

  const problem = blockError ?? access.error ?? invite.error;

  if (paper !== null) {
    return (
      <StudioQuizPaper
        key={paper.attemptId}
        attemptId={paper.attemptId}
        quizName={paper.name}
        onClose={() => setPaper(null)}
        onChanged={access.reload}
        onDeleted={() => {
          setPaper(null);
          access.reload();
        }}
      />
    );
  }

  return (
    <StudioDialog open={row !== null} onClose={onClose} size="lg" title={row?.full_name ?? ""} footer={footer}>
      {row !== null && (
        <div className="grid grid-cols-1 gap-5" data-testid={asking ? "studio-learner-block-step" : "studio-learner"}>
          {problem !== null && <StudioNote tone="bad">{problem}</StudioNote>}

          {asking ? (
            <StudioNote tone="wait">{t("learners.blockWarning")}</StudioNote>
          ) : (
            <>
              {row.status === "BLOCKED" && <StudioNote tone="bad">{t("learners.blockedNote")}</StudioNote>}

              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Fact label={tSales("col.email")}>
                  <ContactLink href={`mailto:${row.email}`}>{row.email}</ContactLink>
                </Fact>
                {row.phone && (
                  <Fact label={tSales("col.phone")}>
                    <ContactLink href={`tel:${row.phone.replace(/[^\d+]/g, "")}`}>{row.phone}</ContactLink>
                  </Fact>
                )}
                <Fact label={tLearners("column.lastActive")}>
                  {row.last_login_at ? day(row.last_login_at) : t("learners.neverIn")}
                </Fact>
              </dl>

              {canManage && row.status === "ACTIVE" && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p className="text-studio-muted min-w-0 flex-1 basis-[14em] text-[13px] leading-[1.7]" aria-live="polite">
                    {invite.state === "sent"
                      ? t.rich("learners.inviteSent", { email: () => <bdi>{row.email}</bdi> })
                      : t("learners.inviteHint")}
                  </p>
                  <StudioButton
                    kind="soft"
                    size="sm"
                    icon={Send}
                    disabled={busy || invite.state !== "idle"}
                    onClick={() => void invite.send()}
                    data-testid="studio-learner-invite"
                  >
                    {t("learners.inviteAction")}
                  </StudioButton>
                </div>
              )}

              {access.loadFailed ? (
                <StudioNote tone="bad">{t("learners.loadFailed")}</StudioNote>
              ) : learner === null ? (
                <div className="grid grid-cols-1 gap-3" data-testid="studio-learner-loading">
                  <StudioSkeleton className="h-5 w-1/3" />
                  <StudioSkeleton className="h-20 w-full" />
                </div>
              ) : (
                <>
                  <Section title={t("learners.coursesTitle")}>
                    {enrollments.length === 0 ? (
                      <p className="text-studio-muted border-studio-rule rounded-studio-control border border-dashed px-4 py-6 text-center text-sm">
                        {t("learners.noCourses")}
                      </p>
                    ) : (
                      <Items>
                        {enrollments.map((e) => (
                          <Item
                            key={e.course_id}
                            title={e.title}
                            meta={t("learners.enrolledOn", { date: day(e.enrolled_at) })}
                            revoked={e.status === "REVOKED"}
                            disabled={busy}
                            onToggle={canManage ? () => void access.toggleCourse(e) : undefined}
                          >
                            {!!e.lessons_total && <Progress done={e.lessons_done} total={e.lessons_total} className="mt-2.5 max-w-56" />}
                          </Item>
                        ))}
                      </Items>
                    )}
                    {canManage && row.status === "ACTIVE" && (
                      <div className="flex justify-end">
                        <StudioButton kind="soft" size="sm" icon={Plus} onClick={() => onGive(row)} data-testid="studio-learner-give">
                          {t("learners.giveAction")}
                        </StudioButton>
                      </div>
                    )}
                  </Section>

                  {quizzes.length > 0 && (
                    <Quizzes
                      quizzes={quizzes}
                      onRead={(attemptId, name) => setPaper({ attemptId, name })}
                    />
                  )}

                  {products.length > 0 && (
                    <Section title={t("learners.booksTitle")}>
                      <Items>
                        {products.map((p) => (
                          <Item
                            key={p.product_id}
                            title={p.title}
                            meta={`${t("learners.ownedOn", { date: day(p.granted_at) })} · ${t("learners.downloads", { count: p.download_count })}`}
                            revoked={p.status === "REVOKED"}
                            disabled={busy}
                            onToggle={canManage ? () => void access.toggleProduct(p) : undefined}
                          />
                        ))}
                      </Items>
                    </Section>
                  )}

                  {access.devices !== null && (
                    <Devices
                      devices={access.devices.list}
                      limit={access.devices.limit}
                      wasReset={access.devicesReset}
                      disabled={busy}
                      onReset={canManage ? () => void access.resetDevices() : undefined}
                    />
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}
    </StudioDialog>
  );
}

/** Lessons finished out of the lessons there are. A dash where there is nothing to finish. */
export function Progress({ done, total, className }: { done?: number; total?: number; className?: string }) {
  const t = useTranslations("studio.learners");
  const tPlan = useTranslations("lms.dashboard.plan");
  const locale = useLocale();
  if (done === undefined || !total) return <span className="text-studio-muted">—</span>;

  const numbers = { done: formatNumber(done, locale), total: formatNumber(total, locale) };
  return (
    <span className={cn("grid grid-cols-1 gap-1.5", className)}>
      <span className="text-studio-muted text-[13px] leading-none whitespace-nowrap">
        {tPlan("usedOf", { used: numbers.done, limit: numbers.total })}
      </span>
      <StudioMeter goal value={done} max={total} label={t("progressLabel", numbers)} />
    </span>
  );
}

/** Where they are signed in now, and signing them out of all of it at once. */
function Devices({
  devices,
  limit,
  wasReset,
  disabled,
  onReset,
}: {
  devices: LearnerDevice[];
  limit: number | null;
  wasReset: boolean;
  disabled: boolean;
  onReset?: () => void;
}) {
  const t = useTranslations("studio.learners.devices");
  const tWatch = useTranslations("studio.watch");
  const locale = useLocale();
  const at = (iso: string) =>
    new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  return (
    <Section title={t("title")}>
      <div data-testid="studio-learner-devices" className="grid grid-cols-1 gap-3">
        {devices.length === 0 ? (
          <p role="status" className="text-studio-muted text-sm leading-[1.8]">
            {t(wasReset ? "done" : "none")}
          </p>
        ) : (
          <ul className="border-studio-rule divide-studio-rule rounded-studio-control divide-y border">
            {devices.map((device) => (
              <li key={device.id} className="p-3">
                <p className="text-studio-ink text-sm font-bold">
                  {device.name === null ? t("unnamed") : <bdi dir="ltr">{device.name}</bdi>}
                </p>
                <p className="text-studio-muted text-[13px] leading-[1.7]">
                  {[
                    device.signed_in_at && t("signedIn", { date: at(device.signed_in_at) }),
                    device.last_used_at && t("lastUsed", { date: at(device.last_used_at) }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-studio-muted text-[13px]">
            {t("limit", { limit: limit === null ? tWatch("noLimit") : tWatch("count", { count: limit }) })}
          </p>
          {onReset && devices.length > 0 && (
            <StudioButton
              kind="soft"
              size="sm"
              icon={LogOut}
              disabled={disabled}
              onClick={onReset}
              data-testid="studio-learner-devices-reset"
            >
              {t("reset")}
            </StudioButton>
          )}
        </div>
      </div>
    </Section>
  );
}

/** The quizzes they handed papers in for: how it stands, and each paper to open. */
function Quizzes({
  quizzes,
  onRead,
}: {
  quizzes: LearnerQuiz[];
  onRead: (attemptId: string, name: string) => void;
}) {
  const t = useTranslations("studio.learners.quizzes");
  const tPaper = useTranslations("studio.quizzes.paper");
  const tResults = useTranslations("studio.quizzes");
  const tQuizzes = useTranslations("courses.quizzes");
  const locale = useLocale();
  const n = (value: number) => formatNumber(value, locale);
  const at = (iso: string) =>
    new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  return (
    <Section title={t("title")}>
      <ul
        className="border-studio-rule divide-studio-rule rounded-studio-control divide-y border"
        data-testid="studio-learner-quizzes"
      >
        {quizzes.map((quiz) => {
          const name = quizName(quiz, tQuizzes("untitled"));
          return (
            <li key={quiz.id} className="grid grid-cols-1 gap-2 p-3">
              <div>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-studio-ink text-sm font-bold [overflow-wrap:anywhere]">
                    <bdi>{name}</bdi>
                  </span>
                  {!quiz.passed && quiz.attempts.some((a) => a.grading === "PENDING") ? (
                    <StudioChip tone="wait">{tResults("waiting.chip")}</StudioChip>
                  ) : (
                    <StudioChip tone={quiz.passed ? "ok" : "bad"}>
                      {tResults(quiz.passed ? "passed" : "notPassed")}
                    </StudioChip>
                  )}
                </p>
                <p className="text-studio-muted text-[13px] leading-[1.7]">
                  <bdi>{quiz.course_title}</bdi>
                  {" · "}
                  {quiz.max_attempts === null
                    ? tPaper("triesNoLimit", { used: n(quiz.attempts_used) })
                    : tPaper("tries", { used: n(quiz.attempts_used), max: n(quiz.max_attempts) })}
                </p>
              </div>
              <ul className="grid grid-cols-1 gap-1">
                {quiz.attempts.map((attempt) => {
                  const when = attempt.submitted_at === null ? "—" : at(attempt.submitted_at);
                  return (
                    <li key={attempt.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <b className="text-studio-ink min-w-11 tabular-nums">
                        {attempt.score === null ? "—" : `${attempt.score}%`}
                      </b>
                      <span className="text-studio-muted min-w-0 flex-1 text-[13px]">{when}</span>
                      <StudioButton
                        kind="quiet"
                        size="sm"
                        onClick={() => onRead(attempt.id, name)}
                        aria-label={t("openNamed", { title: name, date: when })}
                      >
                        {tPaper("open")}
                      </StudioButton>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-3">
      <h3 className="text-studio-ink text-sm font-bold">{title}</h3>
      {children}
    </section>
  );
}

function Items({ children }: { children: ReactNode }) {
  return <ul className="border-studio-rule divide-studio-rule rounded-studio-control divide-y border">{children}</ul>;
}

/** Something the learner holds, or held: its button does the one thing left to do with it. */
function Item({
  title,
  meta,
  revoked,
  disabled,
  onToggle,
  children,
}: {
  title: string;
  meta: string;
  revoked: boolean;
  disabled: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}) {
  const t = useTranslations("studio.learners");
  const tLearners = useTranslations("courses.learners");
  const tSales = useTranslations("courses.sales");

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
      <div className="min-w-0 flex-1 basis-[12em]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-studio-ink text-sm font-bold [overflow-wrap:anywhere]">
            <bdi>{title}</bdi>
          </span>
          {revoked && <StudioChip tone="bad">{tSales("accessRevoked")}</StudioChip>}
        </p>
        <p className="text-studio-muted text-[13px] leading-[1.7]">{meta}</p>
        {children}
      </div>
      {onToggle && (
        <StudioButton
          size="sm"
          kind={revoked ? "outline" : "danger"}
          disabled={disabled}
          onClick={onToggle}
          aria-label={revoked ? t("restoreItem", { title }) : t("revokeItem", { title })}
        >
          {revoked ? tLearners("restore") : tLearners("revoke")}
        </StudioButton>
      )}
    </li>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-studio-muted text-[13px]">{label}</dt>
      <dd className="text-studio-ink font-bold [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function ContactLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      dir="ltr"
      className="studio-focus text-studio-blue-ink inline-flex min-h-10 items-center rounded underline-offset-4 hover:underline"
    >
      {children}
    </a>
  );
}
