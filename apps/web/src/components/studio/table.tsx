import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The shell of a data table: a real `<table>` that scrolls sideways inside its own box when the
 * columns do not fit, so the page itself never does. Put it in a `<StudioPanel flush>`.
 *
 *   <StudioTable caption="Orders" head={<><StudioTh>Learner</StudioTh><StudioTh end>Amount</StudioTh></>}>
 *     <StudioTr><StudioTd>…</StudioTd><StudioTd end>…</StudioTd></StudioTr>
 *   </StudioTable>
 *
 * `caption` is read by a screen reader and not shown. On a phone, prefer a `StudioList` of rows to
 * a table of more than three columns.
 */
export function StudioTable({
  caption,
  head,
  children,
  className,
}: {
  caption: string;
  head: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("w-full overflow-x-auto", className)}>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-studio-rule border-b">{head}</tr>
        </thead>
        <tbody className="divide-studio-rule divide-y">{children}</tbody>
      </table>
    </div>
  );
}

/** A column heading. `end` aligns it with a column of numbers. */
export function StudioTh({ children, end = false, className }: { children?: ReactNode; end?: boolean; className?: string }) {
  return (
    <th
      scope="col"
      className={cn(
        "text-studio-muted px-4 py-3 text-[13px] font-bold whitespace-nowrap md:px-6",
        end ? "text-end" : "text-start",
        className,
      )}
    >
      {children}
    </th>
  );
}

/**
 * A row. `onClick` makes the whole row a target for a mouse; it is not reachable by keyboard, so a
 * cell still holds the real button or link that does the same thing.
 */
export function StudioTr({ children, onClick, className }: { children: ReactNode; onClick?: () => void; className?: string }) {
  return (
    <tr onClick={onClick} className={cn("hover:bg-studio-sunken/60 transition-colors", onClick && "cursor-pointer", className)}>
      {children}
    </tr>
  );
}

/** A cell. `end` for numbers and money, which also never wrap. */
export function StudioTd({ children, end = false, className }: { children?: ReactNode; end?: boolean; className?: string }) {
  return (
    <td className={cn("text-studio-ink px-4 py-3.5 align-middle md:px-6", end && "text-end whitespace-nowrap tabular-nums", className)}>
      {children}
    </td>
  );
}
