"use client";

import { Bot, Copy, Loader2, Plus, Send, Unlink, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { SectionCard } from "@/components/settings/section-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import {
  createAssistantGroup,
  getAssistant,
  linkAssistantNumber,
  sendAssistantSummaryNow,
  unlinkAssistant,
  updateAssistant,
  type AssistantPatch,
  type AssistantState,
} from "@/lib/whatsapp-assistant-api";
import { cn } from "@/lib/utils";

const inputClass =
  "border-input bg-background focus:border-primary focus:ring-primary/20 w-full rounded-xl border px-3 py-2 text-sm outline-none transition-all focus:ring-2 disabled:opacity-50";

const MAX_TIMES = 6;
const pad = (n: number) => String(n).padStart(2, "0");
/** The hours of a 24-hour clock and the minutes in steps of five. */
const HOURS = Array.from({ length: 24 }, (_, h) => pad(h));
const MINUTES = Array.from({ length: 12 }, (_, m) => pad(m * 5));

/**
 * WhatsApp page → "مساعد واتساب" (opt-in `whatsapp.assistant`). The academy makes ONE WhatsApp
 * group from here; its linked number then posts the day's summary into that group at the hours
 * picked below, and answers the requests typed in it. Nothing is sent to, or read in, any other
 * chat.
 *
 * `connectionVersion` bumps when the number links or drops, so the card reloads with it.
 */
export function WhatsAppAssistantManager({
  connectionVersion = 0,
}: {
  connectionVersion?: number;
}) {
  const t = useTranslations("whatsappAssistant");
  const toast = useToast();

  const [state, setState] = useState<AssistantState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // The new-group form.
  const [name, setName] = useState("");
  const [members, setMembers] = useState("");
  // Where it sends: a new group, or one private number.
  const [target, setTarget] = useState<"GROUP" | "NUMBER">("GROUP");
  const [phone, setPhone] = useState("");
  // The hour being added, and the "are you sure" of unlinking.
  const [newTime, setNewTime] = useState("");
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await getAssistant());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, connectionVersion]);

  /** Run one action against the API; its answer is the card's new state. */
  async function run(
    key: string,
    action: () => Promise<AssistantState>,
    done?: string,
  ) {
    setBusy(key);
    setError(null);
    try {
      setState(await action());
      if (done) toast.success(done);
    } catch (err) {
      const body =
        err instanceof ApiError
          ? (err.body as { error?: string } | undefined)
          : undefined;
      const known =
        body?.error && t.has(`errors.${body.error}`)
          ? t(`errors.${body.error}`)
          : null;
      setError(known ?? (err instanceof ApiError ? err.message : String(err)));
    } finally {
      setBusy(null);
    }
  }

  const patch = (key: string, body: AssistantPatch, done?: string) =>
    run(key, () => updateAssistant(body), done);

  if (state === null) {
    return error ? (
      <AlertBanner variant="error" message={error} />
    ) : (
      <div
        className="flex items-center justify-center py-8"
        data-testid="assistant-loading"
      >
        <Loader2 className="text-primary size-6 animate-spin" aria-hidden />
      </div>
    );
  }

  const a = state.assistant;
  const memberList = members
    .split(/[\n,،]+/)
    .map((m) => m.trim())
    .filter(Boolean);

  return (
    <SectionCard
      icon={Bot}
      title={t("title")}
      description={t("description")}
      iconClassName="bg-gradient-to-br from-emerald-500 to-teal-600 shadow-emerald-500/25"
      testId="assistant"
    >
      {error && (
        <div className="mb-4">
          <AlertBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        </div>
      )}

      {a === null ? (
        <div className="space-y-4" data-testid="assistant-create">
          <div
            className="bg-muted inline-flex rounded-xl p-1 text-sm"
            role="tablist"
          >
            {(["GROUP", "NUMBER"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={target === kind}
                onClick={() => setTarget(kind)}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-medium",
                  target === kind
                    ? "bg-background shadow-sm"
                    : "text-muted-foreground",
                )}
                data-testid={`assistant-target-${kind}`}
              >
                {t(`create.target.${kind}`)}
              </button>
            ))}
          </div>
          {target === "GROUP" ? (
            <>
              <p className="text-muted-foreground text-sm">
                {t("create.intro")}
              </p>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("create.name")}</span>
                <input
                  className={inputClass}
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("create.namePlaceholder")}
                  data-testid="assistant-name"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">
                  {t("create.members")}
                </span>
                <span className="text-muted-foreground block text-xs">
                  {t("create.membersHint")}
                </span>
                <textarea
                  dir="ltr"
                  rows={3}
                  className={cn(inputClass, "resize-y")}
                  value={members}
                  onChange={(e) => setMembers(e.target.value)}
                  placeholder={"+201001234567\n+201112223334"}
                  data-testid="assistant-members"
                />
              </label>
              <div className="flex justify-end">
                <Button
                  disabled={
                    busy !== null ||
                    name.trim() === "" ||
                    memberList.length === 0
                  }
                  onClick={() =>
                    void run(
                      "create",
                      () =>
                        createAssistantGroup({
                          name: name.trim(),
                          members: memberList,
                        }),
                      t("create.done"),
                    )
                  }
                  data-testid="assistant-create-button"
                >
                  {busy === "create" ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="size-4" aria-hidden />
                  )}
                  {t("create.button")}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                {t("create.numberIntro")}
              </p>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("create.phone")}</span>
                <input
                  dir="ltr"
                  className={inputClass}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+201001234567"
                  data-testid="assistant-phone"
                />
              </label>
              <div className="flex justify-end">
                <Button
                  disabled={busy !== null || phone.trim() === ""}
                  onClick={() =>
                    void run(
                      "create",
                      () => linkAssistantNumber(phone.trim()),
                      t("create.numberDone"),
                    )
                  }
                  data-testid="assistant-link-number"
                >
                  {busy === "create" ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="size-4" aria-hidden />
                  )}
                  {t("create.numberButton")}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {/* The group */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
            <div className="min-w-0">
              <p
                className="text-sm font-semibold"
                data-testid="assistant-group-name"
              >
                {a.mode === "NUMBER" ? (
                  <span dir="ltr">+{a.recipient_phone}</span>
                ) : (
                  a.group_name
                )}
              </p>
              {a.mode === "NUMBER" && (
                <p className="text-muted-foreground mt-1 text-xs">
                  {t("numberHint")}
                </p>
              )}
              {a.invite_link && (
                <button
                  type="button"
                  className="text-muted-foreground mt-1 inline-flex max-w-full items-center gap-1.5 text-xs hover:underline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(a.invite_link ?? "");
                    toast.success(t("linkCopied"));
                  }}
                  data-testid="assistant-invite"
                >
                  <Copy className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate" dir="ltr">
                    {a.invite_link}
                  </span>
                </button>
              )}
              {a.mode === "GROUP" && (
                <p className="text-muted-foreground mt-1 text-xs">
                  {t("inviteHint")}
                </p>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <span>{a.is_active ? t("active") : t("paused")}</span>
              <Switch
                checked={a.is_active}
                disabled={busy !== null}
                onChange={(e) =>
                  void patch("active", { is_active: e.target.checked })
                }
                aria-label={t("active")}
                data-testid="assistant-active"
              />
            </label>
          </div>

          {/* The daily summary */}
          <div className="space-y-3 rounded-xl border p-3">
            <div>
              <p className="text-sm font-semibold">{t("digest.title")}</p>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {t("digest.hint", { timezone: state.timezone })}
              </p>
            </div>
            <div
              className="flex flex-wrap items-center gap-2"
              data-testid="assistant-times"
            >
              {a.digest_times.length === 0 && (
                <span className="text-muted-foreground text-xs">
                  {t("digest.none")}
                </span>
              )}
              {a.digest_times.map((time) => (
                <span
                  key={time}
                  className="bg-muted inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-sm tabular-nums"
                >
                  {time}
                  <button
                    type="button"
                    disabled={busy !== null}
                    aria-label={t("digest.remove", { time })}
                    onClick={() =>
                      void patch("times", {
                        digest_times: a.digest_times.filter((x) => x !== time),
                      })
                    }
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ))}
              {a.digest_times.length < MAX_TIMES && (
                <span className="inline-flex items-center gap-1.5">
                  {/* Two lists, not the browser's time box: that one shows AM/PM on many devices. */}
                  <span className="inline-flex items-center gap-1" dir="ltr">
                    <select
                      className={cn(inputClass, "w-20 py-1 tabular-nums")}
                      value={newTime.slice(0, 2)}
                      onChange={(e) =>
                        setNewTime(
                          `${e.target.value}:${newTime.slice(3, 5) || "00"}`,
                        )
                      }
                      aria-label={t("digest.hour")}
                      data-testid="assistant-new-hour"
                    >
                      <option value="">--</option>
                      {HOURS.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                    :
                    <select
                      className={cn(inputClass, "w-20 py-1 tabular-nums")}
                      value={newTime.slice(3, 5)}
                      disabled={newTime === ""}
                      onChange={(e) =>
                        setNewTime(`${newTime.slice(0, 2)}:${e.target.value}`)
                      }
                      aria-label={t("digest.minute")}
                      data-testid="assistant-new-minute"
                    >
                      {MINUTES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      busy !== null ||
                      !/^\d{2}:\d{2}$/.test(newTime) ||
                      a.digest_times.includes(newTime)
                    }
                    onClick={() => {
                      void patch("times", {
                        digest_times: [...a.digest_times, newTime],
                      });
                      setNewTime("");
                    }}
                    data-testid="assistant-add-time"
                  >
                    <Plus className="size-4" aria-hidden />
                    {t("digest.add")}
                  </Button>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={a.digest_lessons}
                  disabled={busy !== null}
                  onChange={(e) =>
                    void patch("parts", { digest_lessons: e.target.checked })
                  }
                  aria-label={t("digest.lessons")}
                  data-testid="assistant-digest-lessons"
                />
                {t("digest.lessons")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={a.digest_trials}
                  disabled={busy !== null}
                  onChange={(e) =>
                    void patch("parts", { digest_trials: e.target.checked })
                  }
                  aria-label={t("digest.trials")}
                  data-testid="assistant-digest-trials"
                />
                {t("digest.trials")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={a.digest_show_status}
                  disabled={busy !== null}
                  onChange={(e) =>
                    void patch("parts", {
                      digest_show_status: e.target.checked,
                    })
                  }
                  aria-label={t("digest.status")}
                  data-testid="assistant-digest-status"
                />
                {t("digest.status")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={a.digest_compact}
                  disabled={busy !== null}
                  onChange={(e) =>
                    void patch("parts", { digest_compact: e.target.checked })
                  }
                  aria-label={t("digest.compact")}
                  data-testid="assistant-digest-compact"
                />
                {t("digest.compact")}
              </label>
              <Button
                variant="outline"
                size="sm"
                className="ms-auto"
                disabled={busy !== null}
                onClick={() =>
                  void run("send", sendAssistantSummaryNow, t("digest.sent"))
                }
                data-testid="assistant-send-now"
              >
                {busy === "send" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Send className="size-4" aria-hidden />
                )}
                {t("digest.sendNow")}
              </Button>
            </div>
          </div>

          {/* Answers to typed requests: a group only — a private chat is never read */}
          {a.mode === "GROUP" && (
            <div className="space-y-3 rounded-xl border p-3">
              <label className="flex items-start justify-between gap-4">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">
                    {t("replies.title")}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block text-xs">
                    {t("replies.hint", { limit: state.replies_per_hour })}
                  </span>
                </span>
                <Switch
                  checked={a.replies_enabled}
                  disabled={busy !== null}
                  onChange={(e) =>
                    void patch("replies", { replies_enabled: e.target.checked })
                  }
                  aria-label={t("replies.title")}
                  data-testid="assistant-replies"
                />
              </label>
              <div
                dir="auto"
                className="rounded-2xl border bg-[#e7f6e4] px-4 py-3 text-sm leading-relaxed whitespace-pre-line text-slate-900 dark:bg-emerald-950/40 dark:text-slate-100"
                data-testid="assistant-menu"
              >
                {state.menu}
              </div>
            </div>
          )}

          {/* What was sent */}
          <div className="space-y-2">
            <p className="text-sm font-semibold">{t("log.title")}</p>
            {state.messages.length === 0 ? (
              <p className="text-muted-foreground text-xs">{t("log.empty")}</p>
            ) : (
              <ul
                className="divide-y rounded-xl border text-sm"
                data-testid="assistant-log"
              >
                {state.messages.map((m) => (
                  <li
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="font-medium">
                        {t.has(`commands.${m.command}`)
                          ? t(`commands.${m.command}`)
                          : m.command}
                      </span>
                      <span className="text-muted-foreground ms-2 text-xs">
                        {m.kind === "REPLY"
                          ? t("log.askedBy", {
                              name: m.asked_by_name ?? m.asked_by_phone ?? "—",
                            })
                          : t(`log.kinds.${m.kind}`)}
                      </span>
                    </span>
                    <span className="flex items-center gap-3 text-xs">
                      <span
                        className={
                          m.status === "FAILED"
                            ? "text-destructive font-medium"
                            : "text-muted-foreground"
                        }
                      >
                        {m.status === "FAILED"
                          ? t("log.failed")
                          : t("log.sent")}
                      </span>
                      <span
                        className="text-muted-foreground tabular-nums"
                        dir="ltr"
                      >
                        {clock(m.created_at, state.timezone)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t pt-4">
            {confirmUnlink ? (
              <>
                <span className="text-muted-foreground text-xs">
                  {t(
                    a.mode === "GROUP"
                      ? "unlink.confirm"
                      : "unlink.confirmNumber",
                  )}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmUnlink(false)}
                >
                  {t("unlink.cancel")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setConfirmUnlink(false);
                    void run("unlink", unlinkAssistant, t("unlink.done"));
                  }}
                  data-testid="assistant-unlink-confirm"
                >
                  {t("unlink.yes")}
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmUnlink(true)}
                data-testid="assistant-unlink"
              >
                <Unlink className="size-4" aria-hidden />
                {t("unlink.button")}
              </Button>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

/** A moment on the ACADEMY's clock (the device's own zone decides nothing): "08 Dec 21:00". */
function clock(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
