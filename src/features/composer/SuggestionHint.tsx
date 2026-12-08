import { Kbd } from "@/ui";

/**
 * Trails a suggestion in the field's (invisible) placeholder, holding room for
 * the Tab hint drawn after it: the field then sizes and wraps as the overlay.
 */
export const HINT_ROOM = " ⇥ Tab ";

/** The Tab key's mark, an arrow into a bar, drawn thin to sit with the key's text. */
function TabKeyIcon() {
    return (
        <svg
            viewBox="0 0 14 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="size-3"
        >
            <path d="M1.5 6h8.5M7.75 3.75 10 6 7.75 8.25M12.5 3v6" />
        </svg>
    );
}

/** The Tab key as the hint draws it. */
function TabKey() {
    return (
        <Kbd className="h-5 rounded-[4px] bg-raised px-1.5 text-[11px]">
            <TabKeyIcon />
            Tab
        </Kbd>
    );
}

/** Spaced and aligned as in the hint. */
const KEY_SLOT = "ml-1.5 inline-flex h-6 items-center align-top";

/**
 * The suggestion and its Tab hint as drawn, for the one-row measure: sized by
 * the text stand-in, the real key, a few pixels wider, wrapped onto a line of
 * its own in a box that had measured as one row.
 */
export function SuggestionMeasure({ suggestion }: { suggestion: string }) {
    return (
        <>
            {suggestion}
            <span className={KEY_SLOT}>
                <TabKey />
            </span>
        </>
    );
}

/**
 * The agent's guess at the next prompt, drawn over the field in its place and
 * type so the Tab hint can follow the text; only the hint takes clicks.
 */
export function SuggestionHint({ suggestion, onUse }: { suggestion: string; onUse: () => void }) {
    return (
        <div className="pointer-events-none col-start-2 row-start-1 min-w-0 px-2 py-1 text-sm leading-6 break-words whitespace-pre-wrap text-muted group-data-tall/composer:col-span-3 group-data-tall/composer:col-start-1 group-data-tall/composer:px-1.5">
            <span aria-hidden="true">{suggestion}</span>
            <button
                type="button"
                tabIndex={-1}
                aria-label="Use suggested prompt"
                onPointerDown={(event) => event.preventDefault()}
                onClick={onUse}
                // As tall as the line and top-aligned in it, so the key centers on the text.
                className={`pointer-events-auto cursor-pointer [&:hover_kbd]:text-text ${KEY_SLOT}`}
            >
                <TabKey />
            </button>
        </div>
    );
}
