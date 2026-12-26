import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import { ADJUSTMENT_SOURCES, type AdjustmentSource } from "@/lib/api";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import { SourceBadge } from "./source-badge";

const show = (source: AdjustmentSource, locale: "ar" | "en" = "en") =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? arMessages : enMessages}>
      <SourceBadge source={source} />
    </NextIntlClientProvider>,
  );

describe("SourceBadge", () => {
  it.each(ADJUSTMENT_SOURCES)("names %s in both languages", (source) => {
    show(source);
    expect(screen.getByText(enMessages.adjustments.source[source])).toBeInTheDocument();
    show(source, "ar");
    expect(screen.getByText(arMessages.adjustments.source[source])).toBeInTheDocument();
  });

  // أنا مسلم, 19–23 December 2026: the server learnt SUBSTITUTE_PAID and the statement of every
  // teacher holding one crashed instead of opening.
  it("leaves out a source it does not know, and does not take the statement down with it", () => {
    const { container } = show("SOMETHING_NEW" as AdjustmentSource);
    expect(container).toBeEmptyDOMElement();
  });
});
