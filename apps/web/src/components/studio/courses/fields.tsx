"use client";

import { ChevronDown, Plus, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioHeading } from "../panel";

/**
 * The form controls of the course screens, as the approved design draws them: a bold label over a
 * tall field with a pale ground and a hairline. 48px fields, 16px text on a phone (a smaller size
 * makes iOS zoom into the page).
 */
export const fieldClass =
  "studio-focus bg-studio-field border-studio-rule-strong text-studio-ink placeholder:text-studio-muted rounded-studio-control min-h-12 w-full min-w-0 border px-3.5 py-2.5 text-base disabled:bg-studio-sunken disabled:text-studio-subtle disabled:cursor-default md:text-[15px]";

export const textareaFieldClass = cn(fieldClass, "resize-y leading-[1.8]");

/** What a control needs to be named by its label and described by its hint. */
export interface FieldProps {
  id: string;
  "aria-describedby": string | undefined;
}

/**
 * A label, its control and a hint. The control is a function of the ids, so the hint describes the
 * field instead of becoming part of its name.
 */
export function StudioField({
  label,
  hint,
  optional,
  children,
  className,
}: {
  label: string;
  hint?: string;
  /** The word shown beside the label of a field that may stay empty. */
  optional?: string;
  children: (props: FieldProps) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={cn("grid min-w-0 grid-cols-1 content-start gap-2", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <label htmlFor={id} className="text-studio-ink text-sm font-bold">
          {label}
        </label>
        {optional && <span className="text-studio-muted text-[13px]">{optional}</span>}
      </div>
      {children({ id, "aria-describedby": hint ? hintId : undefined })}
      {hint && (
        <p id={hintId} className="text-studio-muted text-[13px] leading-[1.7]">
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * An on/off setting: its name and what it does, with a switch at the far end. The whole row is the
 * target. `bare` leaves only the switch, for a row that already shows the name.
 */
export function StudioSwitch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  bare = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  bare?: boolean;
}) {
  const hintId = useId();
  return (
    <label className={cn("flex items-center", bare ? "min-h-10" : "min-h-12 gap-4 py-3", disabled ? "cursor-default" : "cursor-pointer")}>
      {!bare && (
        <span className="min-w-0 flex-1">
          <span className="text-studio-ink block text-sm font-bold">{label}</span>
          {hint && (
            <span id={hintId} aria-hidden className="text-studio-muted mt-0.5 block text-[13px] leading-[1.7]">
              {hint}
            </span>
          )}
        </span>
      )}
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        aria-describedby={hint && !bare ? hintId : undefined}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="studio-focus bg-studio-rule-strong checked:bg-studio-blue before:bg-studio-surface relative h-6 w-11 shrink-0 cursor-[inherit] appearance-none rounded-full transition-colors before:absolute before:inset-y-[3px] before:start-[3px] before:size-[18px] before:rounded-full before:transition-transform checked:before:translate-x-5 disabled:opacity-60 rtl:checked:before:-translate-x-5"
      />
    </label>
  );
}

/** A list of short lines (what they will learn, who it is for): one field per line, add and remove. */
export function StudioLines({
  label,
  hint,
  optional,
  items,
  onChange,
  disabled = false,
  placeholder,
  addLabel,
  removeLabel,
  max,
  maxLabel,
}: {
  label: string;
  hint?: string;
  optional?: string;
  items: string[];
  onChange: (items: string[]) => void;
  disabled?: boolean;
  placeholder: string;
  addLabel: string;
  /** Names the remove button of line `n` (from 1). */
  removeLabel: (n: number) => string;
  max: number;
  maxLabel: string;
}) {
  const id = useId();
  // The line just added takes the cursor; one that was already there does not.
  const [added, setAdded] = useState<number | null>(null);
  const add = () => {
    setAdded(items.length);
    onChange([...items, ""]);
  };

  return (
    <div role="group" aria-labelledby={`${id}-label`} className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span id={`${id}-label`} className="text-studio-ink text-sm font-bold">
          {label}
        </span>
        {optional && <span className="text-studio-muted text-[13px]">{optional}</span>}
      </div>
      {hint && <p className="text-studio-muted text-[13px] leading-[1.7]">{hint}</p>}
      {items.map((value, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <input
            value={value}
            aria-label={`${label} ${index + 1}`}
            placeholder={placeholder}
            disabled={disabled}
            autoFocus={added === index}
            onChange={(e) => onChange(items.map((row, i) => (i === index ? e.target.value : row)))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || items.length >= max || value.trim() === "") return;
              e.preventDefault();
              add();
            }}
            className={fieldClass}
          />
          {!disabled && (
            <StudioIconButton
              icon={X}
              label={removeLabel(index + 1)}
              onClick={() => onChange(items.filter((_, i) => i !== index))}
            />
          )}
        </div>
      ))}
      {!disabled &&
        (items.length >= max ? (
          <p className="text-studio-muted text-[13px]">{maxLabel}</p>
        ) : (
          <StudioButton kind="quiet" size="sm" icon={Plus} onClick={add} className="justify-self-start">
            {addLabel}
          </StudioButton>
        ))}
    </div>
  );
}

/**
 * A card that starts closed: what most courses never need, one press away. Its name and one line
 * saying what is inside (or what is already set) stay visible. A native `<details>`, so it opens
 * from the keyboard and to the browser's own "find in page".
 *
 * `row` draws it as one line of a card that holds several (put them in a `divide-y` card): no border
 * of its own and a smaller name. `aside` sits before the arrow: a count, a chip.
 */
export function StudioDisclosure({
  title,
  summary,
  children,
  open,
  row = false,
  aside,
  className,
  ...props
}: {
  title: string;
  summary?: ReactNode;
  children: ReactNode;
  /** Start open: something inside needs an answer. */
  open?: boolean;
  row?: boolean;
  aside?: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <details
      open={open}
      className={cn("group/more min-w-0", !row && "bg-studio-surface border-studio-rule rounded-studio border", className)}
      {...props}
    >
      <summary className={cn("studio-focus rounded-studio flex min-h-14 cursor-pointer list-none items-center gap-3 p-4 md:px-6 [&::-webkit-details-marker]:hidden", row ? "py-3 md:py-3.5" : "md:py-5")}>
        <span className="min-w-0 flex-1">
          {row ? <h3 className="text-studio-ink text-[15px] leading-[1.6] font-bold">{title}</h3> : <StudioHeading>{title}</StudioHeading>}
          {summary && <span className="text-studio-muted block text-[13px] leading-[1.7]">{summary}</span>}
        </span>
        {aside}
        <ChevronDown
          aria-hidden
          strokeWidth={1.85}
          className="text-studio-subtle size-5 shrink-0 transition-transform group-open/more:rotate-180"
        />
      </summary>
      <div className="grid grid-cols-1 gap-5 px-4 pb-4 md:px-6 md:pb-6">{children}</div>
    </details>
  );
}
