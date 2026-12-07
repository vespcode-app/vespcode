import { cn } from "@/lib/cn";

/**
 * The pickers in and under the composer: a small rounded trigger, the
 * dropdown it opens, its rows and footer buttons.
 */

/** A picker inside the composer box, beside the send button. */
export const pickerTriggerClassName = cn(
    // The composer sets `--picker-radius` so its controls nest in its corners.
    "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-[var(--picker-radius,6px)] px-2",
    "text-[13px] text-muted outline-none select-none",
    "transition-[color,background-color,border-radius] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
    "hover:bg-hover hover:text-text",
    "data-[popup-open]:bg-hover data-[popup-open]:text-text"
);

/** A chip under the composer. */
export const chipClassName = cn(
    "inline-flex h-6 min-w-0 max-w-64 items-center gap-1.5 rounded-md px-2 whitespace-nowrap",
    "text-xs text-muted outline-none select-none transition-colors duration-150"
);

export const chipTriggerClassName = cn(
    chipClassName,
    "hover:bg-hover hover:text-text",
    "data-[popup-open]:bg-hover data-[popup-open]:text-text"
);

/** The dropdown; the width is the caller's. */
export const popupClassName = cn(
    // The overlay layer it mounts into is click-through.
    "pointer-events-auto flex max-w-[var(--available-width)] flex-col overflow-hidden outline-none",
    "rounded-lg border border-border bg-surface text-text shadow-lg shadow-shadow/25",
    "origin-[var(--transform-origin)] transition-[opacity,scale] duration-150 ease-out",
    "data-[starting-style]:scale-98 data-[starting-style]:opacity-0",
    "data-[ending-style]:scale-98 data-[ending-style]:opacity-0"
);

export const footerButtonClassName = cn(
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px] text-text outline-none select-none",
    "hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
);

/*
 * The card pickers (folder, branch): the dropdown (`popupClassName`), rows
 * with their detail shown while highlighted, a footer, menus beside a row.
 */

/** The search on top of a card, edge to edge. */
export const cardSearchClassName =
    "-mx-1 -mt-1 mb-1 flex shrink-0 items-center gap-2 border-b border-border/80 px-3";

export const cardListClassName =
    "hide-scrollbar flex max-h-[17rem] flex-col gap-0.5 overflow-y-auto overscroll-contain empty:hidden";

export const cardRowClassName = cn(
    "group/row flex h-7.5 shrink-0 cursor-pointer items-center gap-2 rounded-md pr-1 pl-2 outline-none select-none",
    "text-[13px] text-text transition-colors duration-100 data-[highlighted]:bg-hover",
    "data-[disabled]:cursor-default data-[disabled]:opacity-50"
);

/** What a row says about itself, after its name: only while it's highlighted. */
export const cardRowDetailClassName =
    "hidden min-w-0 truncate text-[11px] text-muted/75 group-data-[highlighted]/row:block";

/** The footer under a card's list. */
export const cardFooterClassName =
    "mt-1 flex flex-col gap-0.5 border-t border-border/80 pt-1 empty:hidden";

export const cardFooterButtonClassName = cn(
    footerButtonClassName,
    "h-7.5 rounded-md px-2 text-left text-[13px] text-text hover:bg-hover",
    "data-[highlighted]:bg-hover data-[popup-open]:bg-hover",
    "data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
);

/** A row's "⋯" menu, beside it. */
export const sideMenuClassName = "w-48 min-w-0";

export const sideMenuItemClassName = "whitespace-nowrap rounded-md [&_svg]:shrink-0";

/**
 * A row's "⋯" button: in place of the row's meta (time, check) while the
 * row is highlighted or hovered, or its menu is open.
 */
export const rowMenuTriggerClassName = cn(
    "pointer-events-auto hidden size-6 shrink-0 items-center justify-center rounded-md text-muted/75 outline-none",
    "transition-colors duration-100 hover:bg-border hover:text-text",
    "group-hover/row:inline-flex group-data-[highlighted]/row:inline-flex",
    "data-[popup-open]:inline-flex data-[popup-open]:bg-border data-[popup-open]:text-text"
);

/** The row's meta, which the "⋯" button takes the place of. */
export const rowMetaClassName =
    "flex h-6 min-w-6 shrink-0 items-center justify-center group-hover/row:hidden group-data-[highlighted]/row:hidden";

export const searchInputClassName =
    "h-9 w-full bg-transparent text-[13px] text-text outline-none placeholder:text-muted";
