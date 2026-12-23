import { useTranslations } from "next-intl";
import { longDay, moneyText } from "../format";
import type { OpenDue } from "../types";

/** The WhatsApp message that asks for what is owed, line by line, with the page to pay on. It is sent by hand. */
export function useReminder() {
  const t = useTranslations("accounts.panel");
  return (name: string, dues: ReadonlyArray<Pick<OpenDue, "title" | "currency" | "remaining_minor" | "due_on">>, payUrl: string | null): string =>
    [
      t("waGreeting", { name }),
      ...(dues.length === 0
        ? [t("waNothing")]
        : dues.map((due) => `• ${due.title}: ${moneyText([{ currency: due.currency, minor: due.remaining_minor }], "ar")} · ${longDay(due.due_on, "ar")}`)),
      ...(payUrl === null ? [] : [t("waLink", { url: payUrl })]),
    ].join("\n");
}
