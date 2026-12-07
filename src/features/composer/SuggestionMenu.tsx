import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A list of suggestions over the composer (the `/` and `@` menus): the keys
 * stay with the field, and the highlighted row is kept in view.
 */
export function SuggestionMenu({
    label,
    highlighted,
    children
}: {
    label: string;
    highlighted: number;
    children: ReactNode;
}) {
    const listRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        listRef.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: "nearest" });
    }, [highlighted]);

    return (
        <div
            role="listbox"
            aria-label={label}
            className={cn(
                "absolute inset-x-0 bottom-full z-20 mb-1.5 overflow-hidden rounded-lg border border-border bg-surface shadow-lg shadow-shadow/25",
                "origin-bottom transition-[opacity,scale] duration-150 ease-out starting:scale-[0.98] starting:opacity-0"
            )}
        >
            <div ref={listRef} className="flex max-h-72 flex-col overflow-y-auto p-1">
                {children}
            </div>
        </div>
    );
}

/** A row of a `SuggestionMenu`: the pointer highlights it, a press picks it. */
export function SuggestionRow({
    index,
    highlighted,
    onHighlight,
    onPick,
    className,
    children
}: {
    index: number;
    highlighted: boolean;
    onHighlight: (index: number) => void;
    onPick: () => void;
    className?: string;
    children: ReactNode;
}) {
    return (
        <div
            role="option"
            aria-selected={highlighted}
            data-index={index}
            onMouseMove={() => onHighlight(index)}
            onMouseDown={(event) => {
                // Keeps the field focused.
                event.preventDefault();
                onPick();
            }}
            className={cn(
                "flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px]",
                highlighted && "bg-hover",
                className
            )}
        >
            {children}
        </div>
    );
}
