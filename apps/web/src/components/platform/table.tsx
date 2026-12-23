"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { formatNumber } from "@/lib/money";
import { PfEmpty } from "./parts";

export interface PfColumn<T> {
  key: string;
  label: string;
  cell: (row: T) => ReactNode;
}

/** Ticking rows: which are ticked, and what ticking one, or the head's box, does. */
export interface PfPicks<T> {
  picked: ReadonlySet<string>;
  onPick: (keys: string[], on: boolean) => void;
  name: (row: T) => string;
}

const inControl = (target: EventTarget | null, row: Element) =>
  target instanceof Element && target.closest("a, button, input, select, label, textarea") !== null && row.contains(target);

/**
 * The design's table: ten rows to a page, a row that opens what it is about, and on a phone a card per row
 * with each value under its own name.
 *
 * `href` makes the row a way in: its first cell should hold a real link to the same place, which is what the
 * keyboard and "open in a new tab" use, so the row itself is not a stop of its own. `onOpen` is for a row that
 * opens something on this page; there the row takes the keyboard.
 */
export function PfTable<T>({
  columns,
  rows,
  rowKey,
  href,
  onOpen,
  picks,
  limit = 10,
  resetKey = "",
  page: givenPage,
  onPage,
  total,
  empty,
  ...rest
}: {
  columns: readonly PfColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  href?: (row: T) => string;
  onOpen?: (row: T) => void;
  picks?: PfPicks<T>;
  limit?: number;
  /** What the list was asked for: when it changes, the table goes back to its first page. */
  resetKey?: string;
  /** The page, when whoever owns the list keeps it (0 is the first). */
  page?: number;
  onPage?: (page: number) => void;
  /** How many there are in all, when the server pages the list and `rows` is only the page that is open. */
  total?: number;
  empty?: ReactNode;
  "data-testid"?: string;
}) {
  const t = useTranslations("platform");
  const router = useRouter();
  const [ownPage, setOwnPage] = useState(0);
  const asked = useRef(resetKey);
  const wanted = givenPage ?? ownPage;
  const go = onPage ?? setOwnPage;

  useEffect(() => {
    if (asked.current === resetKey) return;
    asked.current = resetKey;
    go(0);
  }, [resetKey, go]);

  if (rows.length === 0) return <>{empty ?? <PfEmpty title={t("none")} />}</>;

  // A list that got shorter (a client was suspended, a proof approved) keeps showing its last page.
  const page = Math.min(Math.max(0, wanted), Math.ceil((total ?? rows.length) / limit) - 1);
  const shown = total === undefined ? rows.slice(page * limit, (page + 1) * limit) : rows;
  const opens = href !== undefined || onOpen !== undefined;
  const open = (row: T) => (href !== undefined ? router.push(href(row)) : onOpen?.(row));
  const all = picks !== undefined && rows.every((row) => picks.picked.has(rowKey(row)));

  return (
    <>
      <div className="pf-scroll">
        <table data-picks={picks !== undefined || undefined} data-testid={rest["data-testid"]}>
          <thead>
            <tr>
              {picks && (
                <th>
                  <input
                    type="checkbox"
                    aria-label={t("pickAll")}
                    checked={all}
                    onChange={(e) => picks.onPick(rows.map(rowKey), e.target.checked)}
                  />
                </th>
              )}
              {columns.map((column) => (
                <th key={column.key}>{column.label}</th>
              ))}
              {opens && <th aria-label={t("open")} />}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const key = rowKey(row);
              return (
                <tr
                  key={key}
                  data-row={key}
                  data-click={opens || undefined}
                  tabIndex={onOpen !== undefined ? 0 : undefined}
                  onClick={
                    opens
                      ? (e: MouseEvent<HTMLTableRowElement>) => {
                          // The row's own links and buttons do what they say, and only that.
                          if (!inControl(e.target, e.currentTarget)) open(row);
                        }
                      : undefined
                  }
                  onKeyDown={
                    onOpen !== undefined
                      ? (e: KeyboardEvent<HTMLTableRowElement>) => {
                          if (e.key === "Enter" && e.target === e.currentTarget) open(row);
                        }
                      : undefined
                  }
                >
                  {picks && (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={picks.name(row)}
                        checked={picks.picked.has(key)}
                        onChange={(e) => picks.onPick([key], e.target.checked)}
                      />
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key} data-col={column.label} data-cell={column.key}>
                      {column.cell(row)}
                    </td>
                  ))}
                  {opens && (
                    <td className="pf-end-col">
                      <span>{t("showDetails")}</span>
                      <ChevronLeft size={16} className="pf-flip" aria-hidden />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <PfPaging page={page} limit={limit} total={total ?? rows.length} onPage={go} />
    </>
  );
}

/** Which rows are open out of how many, and the way to the others. Nothing when they all fit. */
export function PfPaging({ page, limit, total, onPage }: { page: number; limit: number; total: number; onPage: (page: number) => void }) {
  const t = useTranslations("platform");
  const locale = useLocale();
  const pages = Math.ceil(total / limit);
  if (pages <= 1) return null;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <div className="pf-paging" data-testid="paging">
      <span>{t("paging", { from: n(page * limit + 1), to: n(Math.min(total, (page + 1) * limit)), total: n(total) })}</span>
      <button type="button" className="pf-ico" aria-label={t("previous")} title={t("previous")} disabled={page === 0} onClick={() => onPage(page - 1)}>
        <ChevronRight size={20} className="pf-flip" aria-hidden />
      </button>
      <span dir="ltr">{`${n(page + 1)} / ${n(pages)}`}</span>
      <button type="button" className="pf-ico" aria-label={t("next")} title={t("next")} disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
        <ChevronLeft size={20} className="pf-flip" aria-hidden />
      </button>
    </div>
  );
}
