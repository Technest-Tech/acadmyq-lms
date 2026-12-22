"use client";

import { Check, ChevronDown, ChevronUp, CircleAlert, CircleCheck, Copy, Lock, Pencil, Plus, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCopyLink } from "@/components/courses/course-link";
import { movedItem } from "@/components/courses/use-course-editor";
import {
  currencyChoices,
  emptied,
  hasAccount,
  lacksNumber,
  offSaleValues,
  usePaymentMethods,
} from "@/components/courses/use-payment-methods";
import type { LmsPaymentMethod, PaymentMethodType } from "@/lib/api";
import { StudioButton, StudioIconButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { fieldClass, StudioField, StudioSwitch } from "../courses/fields";
import { currencyName } from "../courses/price-field";
import { StudioChip, StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";
import { MethodDialog } from "./method-dialog";
import { METHOD_ICON } from "./method-icon";

type Open = { kind: "add" } | { kind: "edit" | "remove"; type: PaymentMethodType; complain?: boolean };

/**
 * `/lms/payments` in the studio: the accounts the trainer's money arrives at, as rows, in the order
 * the checkout lists them. Each change (add, edit, on or off, move) is stored when it is made.
 *
 * Loading, saving and the rules are `usePaymentMethods`, shared with the school's page. Whoever
 * watches the orders may read the accounts; `payment_method.manage` changes them; the currency needs
 * `payment_settings.manage`. The server enforces all three.
 */
export function StudioPaymentsScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  return can("course_order.read") || can("payment_method.manage") ? <Payments /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

function Payments() {
  const t = useTranslations("courses.payments");
  const tMethod = useTranslations("courses.sales.method");
  const tStudio = useTranslations("studio.payments");
  const tCourses = useTranslations("studio.courses");
  const locale = useLocale();
  const page = usePaymentMethods();
  const { methods, canManage, saving, alert, store } = page;
  const [open, setOpen] = useState<Open | null>(null);

  const title = <StudioPageHeader title={t("title")} />;

  if (page.loading) {
    return (
      <>
        {title}
        <div data-testid="payments-loading" className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)]">
          <StudioSkeleton className="rounded-studio h-72 w-full" />
          <StudioSkeleton className="rounded-studio h-48 w-full" />
        </div>
      </>
    );
  }
  if (page.loadFailed) {
    return (
      <>
        {title}
        <StudioNote
          tone="bad"
          data-testid="payments-failed"
          action={
            <StudioButton size="sm" onClick={() => void page.reload()}>
              {tCourses("retry")}
            </StudioButton>
          }
        >
          {tStudio("failed")}
        </StudioNote>
      </>
    );
  }

  const ordered = [...methods].sort((a, b) => a.position - b.position);
  const accounts = ordered.filter(hasAccount);
  const free = ordered.filter((m) => !hasAccount(m));

  /** All four slots go back each time, the accounts first, numbered as they stand. */
  const put = (next: LmsPaymentMethod[]) => {
    const kept = new Set(next.map((m) => m.type));
    return store([...next, ...ordered.filter((m) => !kept.has(m.type))].map((m, position) => ({ ...m, position })));
  };
  const change = (method: LmsPaymentMethod) =>
    put(accounts.some((m) => m.type === method.type) ? accounts.map((m) => (m.type === method.type ? method : m)) : [...accounts, method]);
  const close = () => {
    page.dismissAlert();
    setOpen(null);
  };
  const start = (next: Open) => {
    page.dismissAlert();
    setOpen(next);
  };
  const thenClose = async (landed: Promise<boolean>) => {
    if (await landed) setOpen(null);
  };

  const editing = open !== null && open.kind !== "add" ? accounts.find((m) => m.type === open.type) : undefined;
  const failure = alert?.variant === "error" ? alert.message : null;
  const add = (
    <StudioButton kind="primary" icon={Plus} onClick={() => start({ kind: "add" })} disabled={saving}>
      {tStudio("add")}
    </StudioButton>
  );

  return (
    <div data-testid="studio-payments">
      {title}

      <div className="grid grid-cols-1 gap-[14px] empty:hidden md:gap-5 [&:not(:empty)]:mb-[14px] md:[&:not(:empty)]:mb-5">
        {alert !== null && open === null && (
          <StudioNote
            tone={alert.variant === "error" ? "bad" : "info"}
            icon={alert.variant === "error" ? CircleAlert : CircleCheck}
            data-testid="payments-alert"
          >
            {alert.message}
          </StudioNote>
        )}
        {accounts.length > 0 && page.noneActive && <StudioNote tone="wait">{t("noneActiveWarning")}</StudioNote>}
        {page.offSale.length > 0 && <StudioNote tone="wait">{tStudio("offSale", offSaleValues(page.offSale, locale))}</StudioNote>}
      </div>

      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(280px,1fr)] xl:grid-cols-[minmax(0,1.83fr)_minmax(300px,1fr)]">
        <StudioPanel
          title={t("accounts")}
          data-testid="payment-accounts"
          aside={canManage && accounts.length > 0 && free.length > 0 ? add : undefined}
        >
          {accounts.length === 0 ? (
            <StudioEmpty
              icon={Wallet}
              title={tStudio("emptyTitle")}
              hint={canManage ? tStudio("emptyHint") : undefined}
              action={canManage ? add : undefined}
              className="py-8"
            />
          ) : (
            <ul className="divide-studio-rule divide-y">
              {accounts.map((method, index) => (
                <AccountRow
                  key={method.type}
                  method={method}
                  canManage={canManage}
                  busy={saving}
                  first={index === 0}
                  last={index === accounts.length - 1}
                  onMove={(by) => {
                    const next = movedItem(accounts, index, index + by);
                    if (next !== null) void put(next);
                  }}
                  onEdit={() => start({ kind: "edit", type: method.type })}
                  onToggle={(is_active) =>
                    is_active && lacksNumber(method)
                      ? start({
                          kind: "edit",
                          type: method.type,
                          complain: true,
                        })
                      : void change({ ...method, is_active })
                  }
                />
              ))}
            </ul>
          )}
        </StudioPanel>

        <div className="grid min-w-0 grid-cols-1 gap-[14px] md:gap-5">
          <StudioPanel title={tStudio("learner.title")} data-testid="payments-learner">
            <div className="text-studio-muted grid grid-cols-1 gap-3 text-sm leading-[1.9]">
              <p>{tStudio("learner.sees")}</p>
              <p>{tStudio("learner.notNeeded")}</p>
            </div>
          </StudioPanel>
          <StudioPanel title={t("currency")}>
            <StudioField label={t("currencyLabel")} hint={tStudio("currencyHint")}>
              {(field) => (
                <select
                  {...field}
                  value={page.currency}
                  disabled={!page.canSetCurrency}
                  onChange={(e) => void page.changeCurrency(e.target.value)}
                  className={fieldClass}
                >
                  {currencyChoices(page.currency).map((code) => (
                    <option key={code} value={code}>
                      {currencyName(code, locale)} ({code})
                    </option>
                  ))}
                </select>
              )}
            </StudioField>
          </StudioPanel>
        </div>
      </div>

      {canManage && (open?.kind === "add" ? free.length > 0 : open?.kind === "edit" && editing !== undefined) && (
        <MethodDialog
          key={open?.kind}
          adding={open?.kind === "add"}
          choices={open?.kind === "add" ? free : [editing!]}
          complain={open?.kind === "edit" && open.complain}
          busy={saving}
          error={failure}
          onClose={close}
          onSave={(method) => void thenClose(change(method))}
          onRemove={() => editing && start({ kind: "remove", type: editing.type })}
        />
      )}
      <ConfirmDialog
        open={canManage && open?.kind === "remove" && editing !== undefined}
        title={editing ? tStudio("removeNamed", { name: tMethod(editing.type) }) : ""}
        body={tStudio("removeBody")}
        confirmLabel={tStudio("remove")}
        busy={saving}
        error={failure}
        onCancel={close}
        // Emptied, it stops being an account: it goes back among the ways not used yet.
        onConfirm={() => editing && void thenClose(put(accounts.filter((m) => m !== editing).concat(emptied(editing))))}
      />
    </div>
  );
}

/** One account: what it is, whose, its number to copy, whether buyers see it, and what can be done. */
function AccountRow({
  method,
  canManage,
  busy,
  first,
  last,
  onMove,
  onEdit,
  onToggle,
}: {
  method: LmsPaymentMethod;
  canManage: boolean;
  busy: boolean;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onEdit: () => void;
  onToggle: (active: boolean) => void;
}) {
  const t = useTranslations("courses.payments");
  const tMethod = useTranslations("courses.sales.method");
  const tStudio = useTranslations("studio.payments");
  const tContent = useTranslations("studio.courses.content");
  const number = method.account_number?.trim() || null;
  const { copied, copy } = useCopyLink(number);
  const Icon = METHOD_ICON[method.type];
  const type = tMethod(method.type);
  const name = method.label?.trim() || type;
  const about = [name === type ? null : type, method.account_name, method.bank_name].filter(Boolean);

  return (
    <li data-testid={`account-${method.type}`} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-1 last:pb-0">
      <div className="flex min-w-0 flex-1 basis-60 items-start gap-3.5">
        <span className="bg-studio-tint text-studio-blue-ink flex size-11 shrink-0 items-center justify-center rounded-full">
          <Icon className="size-[22px]" aria-hidden strokeWidth={1.7} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-studio-ink text-[15px] leading-[1.6] font-bold [overflow-wrap:anywhere]">{name}</h3>
            <StudioChip tone={method.is_active ? "ok" : "neutral"}>{method.is_active ? t("active") : tStudio("off")}</StudioChip>
          </div>
          {about.length > 0 && <p className="text-studio-muted text-[13px] leading-[1.7] [overflow-wrap:anywhere]">{about.join(" · ")}</p>}
          {number !== null ? (
            <p className="flex items-center gap-1">
              <bdi dir="ltr" className="text-studio-ink min-w-0 text-sm font-bold [overflow-wrap:anywhere]">
                {number}
              </bdi>
              <StudioIconButton
                icon={copied ? Check : Copy}
                label={copied ? tStudio("copied") : tStudio("copyNamed", { name })}
                onClick={copy}
              />
            </p>
          ) : method.instructions ? (
            <p className="text-studio-muted line-clamp-2 text-[13px] leading-[1.7] [overflow-wrap:anywhere]">{method.instructions}</p>
          ) : null}
        </div>
      </div>
      {canManage && (
        <div className="ms-auto flex shrink-0 items-center gap-0.5">
          {!(first && last) && (
            <>
              <StudioIconButton
                icon={ChevronUp}
                label={tContent("moveUp", { title: name })}
                disabled={busy || first}
                onClick={() => onMove(-1)}
                className="disabled:opacity-35"
              />
              <StudioIconButton
                icon={ChevronDown}
                label={tContent("moveDown", { title: name })}
                disabled={busy || last}
                onClick={() => onMove(1)}
                className="disabled:opacity-35"
              />
            </>
          )}
          <StudioIconButton icon={Pencil} label={tStudio("editNamed", { name })} disabled={busy} onClick={onEdit} className="me-2.5" />
          <StudioSwitch bare checked={method.is_active} disabled={busy} onChange={onToggle} label={tStudio("showNamed", { name })} />
        </div>
      )}
    </li>
  );
}
