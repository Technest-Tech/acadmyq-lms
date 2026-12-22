"use client";

import { Check, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCouponForm } from "@/components/courses/use-coupons";
import type { Coupon, CourseRow } from "@/lib/api";
import { StudioButton } from "../button";
import { currencyName } from "../courses/price-field";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { StudioSegmented } from "../segmented";
import { StudioField, studioFieldClass } from "../toolbar";

/** A new coupon, or a change to one: how much it takes off, which course, until when, how many times. */
export function CouponDialog({
  coupon,
  courses,
  currency,
  onClose,
  onSaved,
}: {
  /** Null for a new one. */
  coupon: Coupon | null;
  /** Null when the courses could not be read. */
  courses: CourseRow[] | null;
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("studio.coupons");
  const tCourses = useTranslations("courses");
  const locale = useLocale();
  const { session } = useAuth();
  const id = useId();
  const form = useCouponForm({ coupon, timeZone: session?.academy?.timezone, onSaved });

  // A free course has no price to take anything off.
  const priced = (courses ?? []).filter((course) => !course.is_free && course.status !== "ARCHIVED");
  const own = coupon?.course_id && !priced.some((c) => c.id === coupon.course_id) ? coupon : null;

  return (
    <StudioDialog
      open
      onClose={onClose}
      size="lg"
      title={coupon === null ? t("create") : t("editTitle", { code: coupon.code })}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <StudioButton kind="quiet" disabled={form.busy} onClick={onClose}>
            {tCourses("form.cancel")}
          </StudioButton>
          <StudioButton
            type="submit"
            form={id}
            kind="primary"
            icon={coupon === null ? Plus : Check}
            disabled={form.busy || !form.ready}
            data-testid="studio-coupon-submit"
          >
            {t(coupon === null ? "form.submit" : "form.save")}
          </StudioButton>
        </div>
      }
    >
      <form
        id={id}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void form.submit();
        }}
      >
        {form.error !== null && <StudioNote tone="bad">{form.error}</StudioNote>}

        {coupon === null && (
          <StudioField label={t("form.code")} hint={t("form.codeHint")}>
            <input
              value={form.code}
              onChange={(e) => form.setCode(e.target.value)}
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              dir="auto"
              placeholder="RAMADAN20"
              className={studioFieldClass}
            />
          </StudioField>
        )}

        <div className="grid grid-cols-1 gap-2">
          <span className="text-studio-ink text-sm font-bold">{t("form.kind")}</span>
          <StudioSegmented<Coupon["kind"]>
            label={t("form.kind")}
            value={form.kind}
            onChange={form.setKind}
            options={[
              { value: "PERCENT", label: t("form.percent") },
              { value: "AMOUNT", label: t("form.amount") },
            ]}
            className="max-w-full justify-self-start"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StudioField
            label={
              form.kind === "PERCENT" ? t("form.percentValue") : t("form.amountValue", { currency: currencyName(currency, locale) })
            }
            hint={t(form.kind === "PERCENT" ? "form.percentHint" : "form.amountHint")}
          >
            <input
              type="number"
              inputMode={form.kind === "PERCENT" ? "numeric" : "decimal"}
              min={form.kind === "PERCENT" ? 1 : 0.01}
              max={form.kind === "PERCENT" ? 100 : undefined}
              step={form.kind === "PERCENT" ? 1 : 0.01}
              value={form.value}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => form.setValue(e.target.value)}
              className={studioFieldClass}
            />
          </StudioField>
          <StudioField label={t("form.course")} hint={t("form.courseHint")}>
            <select value={form.courseId} onChange={(e) => form.setCourseId(e.target.value)} className={studioFieldClass}>
              <option value="">{t("allCourses")}</option>
              {own !== null && <option value={own.course_id ?? ""}>{own.course_title}</option>}
              {priced.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          </StudioField>
          <StudioField label={t("form.ends")} hint={t("form.endsHint")}>
            <input type="date" value={form.endsOn} onChange={(e) => form.setEndsOn(e.target.value)} className={studioFieldClass} />
          </StudioField>
          <StudioField label={t("form.maxUses")} hint={t("form.maxUsesHint")}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={100000}
              value={form.maxUses}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => form.setMaxUses(e.target.value)}
              className={studioFieldClass}
            />
          </StudioField>
        </div>

        <p className="text-studio-muted text-[13px] leading-[1.8]">{t(coupon === null ? "form.once" : "form.ordersStay")}</p>
      </form>
    </StudioDialog>
  );
}
