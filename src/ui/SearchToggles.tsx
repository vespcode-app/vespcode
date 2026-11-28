import type { ReactNode } from "react";
import { TextAaIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";

export type SearchToggle = "caseSensitive" | "wholeWord" | "regex";

const TOGGLES: { key: SearchToggle; label: string; glyph: ReactNode }[] = [
    { key: "caseSensitive", label: "Match case", glyph: <TextAaIcon className="size-3.5" /> },
    {
        key: "wholeWord",
        label: "Match whole word",
        glyph: <span className="text-[10px] leading-none font-semibold underline underline-offset-2">ab</span>
    },
    {
        key: "regex",
        label: "Use regular expression",
        glyph: <span className="font-mono text-[10.5px] leading-none font-semibold">.*</span>
    }
];

/**
 * A text search's options at the end of its field: match case, match whole
 * word, regular expression. Pressing one keeps the caret in the field.
 */
export function SearchToggles({
    value,
    onToggle
}: {
    value: Record<SearchToggle, boolean>;
    onToggle: (toggle: SearchToggle) => void;
}) {
    return (
        <span className="-mr-1 flex shrink-0 items-center gap-px">
            {TOGGLES.map(({ key, label, glyph }) => (
                <IconButton
                    key={key}
                    label={label}
                    aria-pressed={value[key]}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => onToggle(key)}
                    className={cn("size-5 rounded", value[key] && "bg-info/15 text-info hover:bg-info/20 hover:text-info")}
                >
                    {glyph}
                </IconButton>
            ))}
        </span>
    );
}
