"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { useLearn } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  LearnApiError,
  learnErrorCode,
  learnForgotPassword,
  learnResetPassword,
} from "@/lib/learn-api";

/** The two halves of "I forgot my password" (docs/lms/10 §2), for both looks. */

/** Asks for the link. The API answers the same whether or not the address belongs to anyone. */
export function useForgotPassword() {
  const t = useTranslations("learn");
  const { academy } = useLearn();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await learnForgotPassword(academy, email.trim());
      setSent(true);
    } catch (err) {
      // The only thing this form can get wrong is the address; anything else is on our side.
      const badAddress =
        err instanceof LearnApiError && err.status === 422 && learnErrorCode(err) === undefined;
      setError(badAddress ? t("auth.emailRequired") : learnError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return { email, setEmail, sent, busy, error, submit };
}

/** Spends the link. It works once, and every open session of this learner ends with it. */
export function useResetPassword() {
  const t = useTranslations("learn");
  const { academy } = useLearn();
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  /** The first password of an account the trainer opened, and not a forgotten one. */
  const first = params.get("new") === "1";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mismatch = confirm !== "" && password !== confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch) return;
    // Said here, in the site's language, and not by a server-side validation sentence.
    if (password.length < 8) {
      setError(t("auth.passwordShort"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await learnResetPassword(academy, {
        token,
        password,
        password_confirmation: confirm,
      });
      setDone(true);
    } catch (err) {
      setError(learnError(err, t));
    } finally {
      setBusy(false);
    }
  }

  return {
    /** The address was cut short on its way here: there is nothing to spend. */
    noToken: token === "",
    first,
    password,
    setPassword,
    confirm,
    setConfirm,
    mismatch,
    done,
    busy,
    error,
    submit,
  };
}
