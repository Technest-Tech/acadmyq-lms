"use client";

import { useTranslations } from "next-intl";
import type { CategoryFilter } from "@/components/courses/use-question-bank";
import { QUESTION_DIFFICULTIES, type BankCategory, type QuestionDifficulty } from "@/lib/api";
import { cn } from "@/lib/utils";
import { fieldClass } from "../courses/fields";

/**
 * The two ways the bank is looked through, beside its search: by category and by difficulty. The bank
 * page, the picker in the quiz builder and the rules of a random draw all choose with these.
 */

/** Every category, the questions that have none, or one category. */
export function CategorySelect({
  value,
  onChange,
  categories,
  all,
  label,
  className,
  ...field
}: {
  value: CategoryFilter;
  onChange: (value: CategoryFilter) => void;
  categories: BankCategory[];
  /** What "every category" is called; left out where one must be chosen. */
  all?: string;
  /** Its name, where no visible label names it. */
  label?: string;
  className?: string;
  id?: string;
  "aria-describedby"?: string | undefined;
}) {
  const t = useTranslations("studio.quizzes.bank");
  return (
    <select
      {...field}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(fieldClass, className)}
    >
      {all !== undefined && <option value="">{all}</option>}
      <option value="none">{t("noCategory")}</option>
      {categories.map((category) => (
        <option key={category.id} value={category.id}>
          {category.name}
        </option>
      ))}
    </select>
  );
}

export function DifficultySelect({
  value,
  onChange,
  any,
  label,
  className,
  ...field
}: {
  value: QuestionDifficulty | "";
  onChange: (value: QuestionDifficulty | "") => void;
  /** What no choice is called: "any" in a filter, "not set" on a question. */
  any: string;
  label?: string;
  className?: string;
  id?: string;
  "aria-describedby"?: string | undefined;
}) {
  const t = useTranslations("studio.quizzes.builder.difficulty");
  return (
    <select
      {...field}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as QuestionDifficulty | "")}
      className={cn(fieldClass, className)}
    >
      <option value="">{any}</option>
      {QUESTION_DIFFICULTIES.map((difficulty) => (
        <option key={difficulty} value={difficulty}>
          {t(difficulty)}
        </option>
      ))}
    </select>
  );
}
