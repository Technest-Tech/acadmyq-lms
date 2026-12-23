"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { poolCount, useBankPool } from "@/components/courses/use-question-bank";
import { DRAW_MOST, type QuizBuilderState } from "@/components/courses/use-quiz-builder";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioDisclosure, StudioField } from "../courses/fields";
import { StudioNote } from "../feedback";
import { CategorySelect, DifficultySelect } from "./bank-fields";

/**
 * Questions each paper takes from the bank at random: "ten from Grammar". Every learner, and every
 * attempt, gets its own. How many a rule can take today is the bank's own count, read here once.
 */
export function QuizDraws({ quiz }: { quiz: QuizBuilderState }) {
  const t = useTranslations("studio.quizzes.builder.draws");
  const tBank = useTranslations("studio.quizzes.bank");
  const { draws, drawProblem } = quiz;
  const bank = useBankPool();
  /** Open from the start when the quiz has rules already. */
  const [startOpen] = useState(draws.length > 0);

  const available = (categoryId: string | null, difficulty: (typeof draws)[number]["difficulty"]) =>
    bank === null ? null : poolCount(bank.pool, categoryId, difficulty);
  const taken = draws.reduce((n, d) => n + (Number(d.take) || 0), 0);

  return (
    <StudioDisclosure
      title={t("title")}
      summary={draws.length > 0 ? t("set", { count: taken }) : t("summary")}
      open={startOpen || draws.length > 0 || undefined}
      data-testid="quiz-draws"
    >
      <div data-part={drawProblem !== null ? "draws" : undefined} className="grid grid-cols-1 gap-4">
        <p className="text-studio-muted text-[13px] leading-[1.8]">{t("hint")}</p>
        {bank !== null && bank.total === 0 && (
          <StudioNote
            action={
              <StudioButton size="sm" href="/lms/quizzes/bank">
                {tBank("title")}
              </StudioButton>
            }
          >
            {t("emptyBank")}
          </StudioNote>
        )}

        {draws.length > 0 && (
          <ul className="grid grid-cols-1 gap-3">
            {draws.map((draw, i) => {
              const can = available(draw.category_id, draw.difficulty);
              const short = can !== null && Number(draw.take) > can;
              return (
                <li
                  key={draw.key}
                  data-testid="quiz-draw"
                  className="border-studio-rule rounded-studio-control grid grid-cols-1 items-start gap-3 border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]"
                >
                  <StudioField label={t("category")}>
                    {(field) => (
                      <CategorySelect
                        {...field}
                        value={draw.category_id ?? "none"}
                        onChange={(value) => quiz.setDraw(draw.key, { category_id: value === "none" ? null : value })}
                        categories={bank?.categories ?? []}
                      />
                    )}
                  </StudioField>
                  <StudioField label={t("difficulty")}>
                    {(field) => (
                      <DifficultySelect
                        {...field}
                        value={draw.difficulty ?? ""}
                        onChange={(value) => quiz.setDraw(draw.key, { difficulty: value || null })}
                        any={t("anyDifficulty")}
                      />
                    )}
                  </StudioField>
                  <StudioField
                    label={t("take")}
                    hint={can === null ? undefined : t(short ? "short" : "available", { count: can })}
                  >
                    {(field) => (
                      <input
                        {...field}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={DRAW_MOST}
                        value={draw.take}
                        onWheel={(e) => e.currentTarget.blur()}
                        onChange={(e) => quiz.setDraw(draw.key, { take: e.target.value })}
                        className={fieldClass}
                      />
                    )}
                  </StudioField>
                  <StudioIconButton
                    icon={Trash2}
                    label={t("remove", { n: i + 1 })}
                    onClick={() => quiz.removeDraw(draw.key)}
                    className="hover:text-studio-bad sm:mt-7"
                  />
                </li>
              );
            })}
          </ul>
        )}

        {drawProblem !== null && (
          <p role="alert" className="text-studio-bad text-[13px] font-bold">
            {t(`problem.${drawProblem}`)}
          </p>
        )}

        <div>
          <StudioButton
            kind="outline"
            size="sm"
            icon={Plus}
            disabled={quiz.busy}
            onClick={() =>
              quiz.addDraw({ category_id: bank?.categories[0]?.id ?? null, difficulty: null, take: "5" })
            }
            data-testid="add-draw"
          >
            {t("add")}
          </StudioButton>
        </div>
      </div>
    </StudioDisclosure>
  );
}
