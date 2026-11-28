import type { KeyboardEvent, ReactNode } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { cardSearchClassName, searchInputClassName } from "@/ui/chip";

/** The search on top of a card, edge to edge, with what sits at its end. */
export function CardSearch({
    id,
    value,
    onChange,
    onKeyDown,
    placeholder,
    controls,
    activeId,
    children
}: {
    id?: string;
    value: string;
    onChange: (value: string) => void;
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
    placeholder: string;
    /** The list it drives. */
    controls: string;
    activeId: string | undefined;
    children?: ReactNode;
}) {
    return (
        <div className={cardSearchClassName}>
            <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted/75" />
            <input
                id={id}
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls={controls}
                aria-activedescendant={activeId}
                aria-label={placeholder}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={placeholder}
                spellCheck={false}
                autoComplete="off"
                className={searchInputClassName}
            />
            {children}
        </div>
    );
}
