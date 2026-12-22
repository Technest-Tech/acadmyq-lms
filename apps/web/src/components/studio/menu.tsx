"use client";

import { Ellipsis, type LucideIcon } from "lucide-react";
import { Fragment } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StudioIconButton } from "./button";

export interface StudioMenuItem {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Takes something away: drawn in red. */
  destructive?: boolean;
}

/**
 * The rest of what can be done to one row, behind three dots. `groups` are drawn with a hairline
 * between them; an empty group is skipped, and a menu with nothing in it is not drawn at all.
 */
export function StudioMenu({
  label,
  groups,
  className,
}: {
  /** Names the button, with what it belongs to: "Options for Workbook". */
  label: string;
  groups: StudioMenuItem[][];
  className?: string;
}) {
  const filled = groups.filter((group) => group.length > 0);
  if (filled.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <StudioIconButton icon={Ellipsis} label={label} className={className} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio min-w-56 [&_[role=menuitem]]:min-h-10">
        {filled.map((group, i) => (
          <Fragment key={group[0]!.label}>
            {i > 0 && <DropdownMenuSeparator />}
            {group.map(({ icon: Icon, label: text, onClick, disabled, destructive }) => (
              <DropdownMenuItem
                key={text}
                onClick={onClick}
                disabled={disabled}
                destructive={destructive}
                className="data-[disabled]:opacity-60"
              >
                <Icon aria-hidden />
                {text}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
