import { cn } from "@/lib/cn";

/** A chat or draft row's main button; `active` while it's what the main pane shows. */
export function rowClassName(active: boolean) {
    return cn(
        "flex h-7.5 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none",
        "transition-colors duration-150",
        active
            ? "bg-hover text-text focus-visible:ring-1 focus-visible:ring-muted/40 focus-visible:ring-inset"
            : "text-muted hover:bg-hover/60 focus-visible:bg-hover/60 focus-visible:text-text"
    );
}

/** A small button over a row's end, shown while the row is hovered (add the group's `group-hover`). */
export const ROW_ACTION = cn(
    "absolute top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center",
    "rounded-md text-muted outline-none",
    "transition-[color,background-color,opacity] duration-150",
    "hover:bg-border/60 hover:text-text focus-visible:bg-border/60 focus-visible:text-text focus-visible:opacity-100",
    "data-[popup-open]:bg-border/60 data-[popup-open]:text-text data-[popup-open]:opacity-100",
    "opacity-0"
);

export const warn = (error: unknown) => console.warn("[sidebar]", error);
