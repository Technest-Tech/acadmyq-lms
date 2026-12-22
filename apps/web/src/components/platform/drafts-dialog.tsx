"use client";

import { Check, Copy, MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useCopyText } from "@/components/courses/use-access-codes";
import { payUrlFor, waLink } from "@/components/finance/account-format";
import type { AccountSummary } from "@/lib/api";
import type { ClientStatus } from "./clients";
import { longDay, moneyText } from "./format";
import { PfDialog } from "./parts";
import type { MoneyLine } from "./work";

/** One message to one client. Nothing is sent from here: the owner reads it, changes it, and sends it themselves. */
export interface Draft {
  id: string;
  name: string;
  phone: string | null;
  text: string;
}

/** Who a message is for and what it is about: a row of the lists has it, and so does a client's file. */
export interface DraftSource {
  client: { id: string; name: string; owner_name: string | null; owner_phone: string | null; account?: Pick<AccountSummary, "pay_token"> | null };
  owed: readonly MoneyLine[];
  end: string | null;
  status: ClientStatus;
}

/** The first words of a message, from what the client owes or when its period ends. */
export function useDrafts() {
  const t = useTranslations("platform.drafts");
  const locale = useLocale();
  return (rows: readonly DraftSource[]): Draft[] =>
    rows.map(({ client, owed, end, status }) => {
      const url = payUrlFor(client.account?.pay_token);
      const about =
        owed.length > 0
          ? t("owed", { amount: moneyText(owed, locale) })
          : end !== null
            ? t(status === "TRIAL" ? "trialEnds" : "ends", { date: longDay(end, locale) })
            : null;
      const hello = client.owner_name ? t("hello", { name: client.owner_name }) : t("helloAll");
      return {
        id: client.id,
        name: client.name,
        phone: client.owner_phone,
        text: [
          about === null ? hello : `${hello} ${about} ${t("close")}`,
          ...(owed.length > 0 && url !== null ? [t("pay", { url })] : []),
        ].join("\n"),
      };
    });
}

export function DraftsDialog({ drafts, title, onClose }: { drafts: readonly Draft[]; title?: string; onClose: () => void }) {
  const t = useTranslations("platform.drafts");
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(drafts.map((d) => [d.id, d.text])));
  const { copied, copy } = useCopyText();

  return (
    <PfDialog title={title ?? t("title")} onClose={onClose} data-testid="drafts">
      <div className="pf-fields">
        <small>{t("note")}</small>
        {drafts.map((draft) => {
          const text = texts[draft.id] ?? "";
          return (
            <div key={draft.id} data-draft={draft.id}>
              <label className="pf-field">
                {draft.name}
                <textarea rows={4} value={text} onChange={(e) => setTexts((all) => ({ ...all, [draft.id]: e.target.value }))} />
              </label>
              <div className="pf-acts" style={{ marginTop: 8 }}>
                {draft.phone ? (
                  <a href={waLink(draft.phone, text)} target="_blank" rel="noopener noreferrer" className="pf-btn">
                    <MessageCircle size={17} aria-hidden />
                    {t("whatsapp")}
                  </a>
                ) : (
                  <small>{t("noPhone")}</small>
                )}
                <button type="button" className="pf-btn" onClick={() => copy(text)}>
                  {copied === text ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}
                  {copied === text ? t("copied") : t("copy")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={onClose}>
          {t("done")}
        </button>
      </div>
    </PfDialog>
  );
}
