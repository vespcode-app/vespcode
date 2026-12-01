import { cn } from "@/lib/cn";

/** A group of rows on the shelf: a hairline parts it from the one above. */
export const shelfSectionClassName = cn(
    "relative not-first:mt-1.5 not-first:pt-1.5",
    "not-first:before:absolute not-first:before:inset-x-2.5 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border"
);

/** A row on the shelf: a 16px glyph (`shelfGlyphClassName`), its text, its buttons. */
export const shelfRowClassName = "flex h-8 items-center gap-2 pr-1 pl-2.5";

/** A worded button in a row, its colour the caller's. */
export const shelfTextButtonClassName = cn(
    "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap outline-none select-none",
    "transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text"
);

export const shelfGlyphClassName = "grid w-4 shrink-0 place-items-center text-muted";
