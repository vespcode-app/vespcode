import type { ComponentProps, ReactNode } from "react";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

type SearchFieldProps = Omit<ComponentProps<"input">, "className" | "type" | "children"> & {
    /** On the box around the field. */
    className?: string;
    /** After the field: a clear button, toggles, a spinner. */
    children?: ReactNode;
};

/**
 * A panel's search box: a magnifier, the field, then `children`. A label, so
 * a press anywhere in the box puts the caret in the field. Other props go to
 * the `<input>`.
 */
export function SearchField({ className, children, ...props }: SearchFieldProps) {
    return (
        <label
            className={cn(
                "flex h-7 min-w-0 cursor-text items-center gap-2 rounded-md border border-border px-2 transition-colors duration-150",
                "hover:border-muted/40 focus-within:border-muted/60 focus-within:hover:border-muted/60",
                className
            )}
        >
            <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted" />
            <input
                type="text"
                spellCheck={false}
                autoComplete="off"
                {...props}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
            />
            {children}
        </label>
    );
}

/** The ✕ at a `SearchField`'s end: clears it, or closes the search. */
function SearchFieldClear({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-label={label}
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted outline-none transition-colors hover:text-text focus-visible:text-text"
        >
            <XIcon className="size-3" />
        </button>
    );
}

SearchField.Clear = SearchFieldClear;
