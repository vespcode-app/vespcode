import type { ComponentType, ReactNode } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { shelfGlyphClassName, shelfRowClassName, shelfTextButtonClassName } from "@/features/composer";
import { cn } from "@/lib/cn";
import { IconButton } from "@/ui";

/** Whether a request is the open one, and how that changes. */
export type Openness = { open: boolean; onOpen: () => void; onFold: () => void };

/** Hairlines and room between an open request and the rows either side of it. */
const openClassName = cn(
    "relative pt-1 pb-2.5",
    "not-first:mt-1.5 not-first:pt-2.5 not-last:mb-1.5 not-last:pb-3.5",
    "before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-border/60 first:before:hidden",
    "after:absolute after:inset-x-2.5 after:bottom-0 after:h-px after:bg-border/60 last:after:hidden"
);

/**
 * A request on the shelf. Folded it's a row: what is asked, about what, and
 * a click opens it. Open, its `title` takes the row, over its `children`.
 */
export function RequestFrame({
    icon: Icon,
    verb,
    target,
    code = false,
    action,
    title,
    openness: { open, onOpen, onFold },
    children
}: {
    icon: ComponentType<{ className?: string }>;
    verb: string;
    target: string;
    /** The target is code (a command). */
    code?: boolean;
    /** What opening the row is for ("Answer"). */
    action: string;
    /** Words, or what stands in for them. */
    title: ReactNode;
    openness: Openness;
    children: ReactNode;
}) {
    if (!open) {
        return (
            <button
                type="button"
                aria-expanded={false}
                onClick={onOpen}
                className={cn(shelfRowClassName, "group/request w-full min-w-0 text-left outline-none")}
            >
                <span className={shelfGlyphClassName}>
                    <Icon className="size-3.5" />
                </span>
                <span className="max-w-[45%] shrink-0 truncate text-muted">{verb}</span>
                <span className={cn("min-w-0 flex-1 truncate text-text", code && "font-mono text-[12.5px]")}>
                    {target}
                </span>
                <span
                    className={cn(
                        shelfTextButtonClassName,
                        "text-muted group-hover/request:bg-hover group-hover/request:text-text",
                        "group-focus-visible/request:bg-hover group-focus-visible/request:text-text"
                    )}
                >
                    {action}
                </span>
            </button>
        );
    }
    return (
        <div role="group" aria-label={target ? `${verb}: ${target}` : verb} className={openClassName}>
            <div className="flex items-start gap-2 pr-1 pl-2.5">
                <span className={cn(shelfGlyphClassName, "h-8")}>
                    <Icon className="size-3.5" />
                </span>
                {typeof title === "string" ? <RequestTitle>{title}</RequestTitle> : title}
                <IconButton label="Fold" side="top" className="mt-1" onClick={onFold}>
                    <CaretDownIcon className="size-3" />
                </IconButton>
            </div>
            {children}
        </div>
    );
}

export function RequestTitle({ children }: { children: ReactNode }) {
    return (
        <span className="min-w-0 flex-1 py-1.5 leading-5 wrap-anywhere whitespace-pre-wrap text-text">{children}</span>
    );
}
