"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { AuthShell, Field, PasswordField } from "@/components/learn/auth-forms";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { LearnButton, LearnNote, learnFieldClass } from "@/components/learn/new/ui";
import { useForgotPassword, useResetPassword } from "@/components/learn/use-password-reset";

/** "I forgot my password" in the new look, both halves. The rules: ../use-password-reset.ts. */

export function LearnForgotPassword() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const id = useId();
  const { siteName } = useLearn();
  const { email, setEmail, sent, busy, error, submit } = useForgotPassword();

  if (sent) {
    return (
      <AuthShell title={t("forgot.sentTitle")} subtitle={t("forgot.sentSubtitle")}>
        <div className="space-y-5">
          <LearnNote tone="ok">{t("forgot.sentBody")}</LearnNote>
          <LearnButton kind="outline" href={href("/login")} className="w-full">
            {t("auth.signIn")}
          </LearnButton>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t("forgot.title")} subtitle={t("forgot.subtitle", { name: siteName })}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {error && <LearnNote tone="bad">{error}</LearnNote>}
        <Field id={id} label={t("auth.email")}>
          <input
            id={id}
            className={learnFieldClass}
            type="email"
            inputMode="email"
            required
            dir="ltr"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <LearnButton type="submit" loading={busy} disabled={email.trim() === ""} className="w-full">
          {t("forgot.send")}
        </LearnButton>
        <LearnButton kind="quiet" size="md" href={href("/login")} className="w-full">
          {t("forgot.backToSignIn")}
        </LearnButton>
      </form>
    </AuthShell>
  );
}

export function LearnResetPassword() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const id = useId();
  const reset = useResetPassword();
  const { error, password, mismatch, first } = reset;

  // Whatever is wrong with the link, a new one puts it right.
  const newLink = (
    <LearnButton kind="outline" href={href("/forgot-password")} className="w-full">
      {t("forgot.title")}
    </LearnButton>
  );

  if (reset.noToken) {
    return (
      <AuthShell title={t("reset.title")}>
        <div className="space-y-5">
          <LearnNote tone="bad">{t("reset.missingToken")}</LearnNote>
          {newLink}
        </div>
      </AuthShell>
    );
  }
  if (reset.done) {
    return (
      <AuthShell title={t(first ? "reset.firstDoneTitle" : "reset.doneTitle")}>
        <div className="space-y-5">
          <LearnNote tone="ok">{t(first ? "reset.firstDoneBody" : "reset.doneBody")}</LearnNote>
          <LearnButton href={href("/login")} className="w-full">
            {t("auth.signIn")}
          </LearnButton>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t(first ? "reset.firstTitle" : "reset.title")} subtitle={t(first ? "reset.firstSubtitle" : "reset.subtitle")}>
      <form onSubmit={(e) => void reset.submit(e)} className="space-y-4">
        {error && <LearnNote tone="bad">{error}</LearnNote>}
        <PasswordField
          id={`${id}-new`}
          label={t(first ? "auth.password" : "reset.newPassword")}
          hint={t("auth.passwordHint")}
          value={password}
          onChange={reset.setPassword}
          autoComplete="new-password"
        />
        <PasswordField
          id={`${id}-again`}
          label={t("reset.confirmPassword")}
          value={reset.confirm}
          onChange={reset.setConfirm}
          autoComplete="new-password"
        />
        {mismatch && <LearnNote tone="bad">{t("reset.mismatch")}</LearnNote>}
        <LearnButton
          type="submit"
          loading={reset.busy}
          disabled={password.length < 8 || mismatch}
          className="w-full"
        >
          {t("reset.submit")}
        </LearnButton>
        {error && newLink}
      </form>
    </AuthShell>
  );
}
