import { useState } from "react";
import {
    ArrowElbowDownRightIcon,
    ArrowUpIcon,
    CaretDownIcon,
    PaperclipIcon,
    PauseIcon,
    PencilSimpleIcon,
    XIcon
} from "@phosphor-icons/react";
import type { QueuedPrompt } from "@/proto";
import { shelfGlyphClassName, shelfRowClassName, shelfSectionClassName } from "@/features/composer";
import { cn } from "@/lib/cn";
import { IconButton } from "@/ui";

const textButton = cn(
    "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap outline-none select-none",
    "transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text"
);

/**
 * Prompts sent while the turn runs, on the composer's shelf: the next to go,
 * the rest shown on demand. Each can be taken back to the composer, sent now
 * (stopping the turn) or dropped. After a stop the queue is held until the
 * next turn the user starts ends; Resume sends its first now.
 */
export function QueueShelf({
    queued,
    held,
    onEdit,
    onSendNow,
    onCancel
}: {
    queued: QueuedPrompt[];
    held: boolean;
    onEdit: (item: QueuedPrompt) => void;
    onSendNow: (id: string) => void;
    onCancel: (id: string) => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const next = queued[0];
    if (!next) return null;
    const open = expanded && queued.length > 1;
    const shown = open ? queued : [next];

    return (
        <div className={shelfSectionClassName}>
            {held && (
                <div className={shelfRowClassName}>
                    <span className={shelfGlyphClassName}>
                        <PauseIcon className="size-3.5" weight="fill" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-text">Queue paused</span>
                    <button type="button" onClick={() => onSendNow(next.id)} className={cn(textButton, "text-text")}>
                        Resume
                    </button>
                </div>
            )}
            {/* Five rows and half of the sixth, so it reads as scrolling. */}
            <ul aria-label="Queued prompts" className="hide-scrollbar max-h-44 overflow-y-auto overscroll-contain">
                {shown.map((item, at) => (
                    <li
                        key={item.id}
                        className={cn(
                            shelfRowClassName,
                            "group/row",
                            // The next one, and its toggle, stay put while the rest scroll.
                            at === 0 && "sticky top-0 z-10 bg-(--shelf)"
                        )}
                    >
                        <span className={shelfGlyphClassName}>
                            {at === 0 && <ArrowElbowDownRightIcon className="size-3.5" />}
                        </span>
                        <span
                            className={cn(
                                "min-w-0 flex-1 truncate transition-colors",
                                at === 0 && !held ? "text-text" : "text-muted group-hover/row:text-text"
                            )}
                        >
                            {item.prompt || "Attached files"}
                        </span>
                        {!!item.attachments?.length && (
                            <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted tabular-nums">
                                <PaperclipIcon className="size-3" />
                                {item.attachments.length}
                            </span>
                        )}
                        {/* Takes no room until the row is hovered or has the keyboard's focus. */}
                        <span
                            className={cn(
                                "flex w-0 shrink-0 overflow-hidden opacity-0 transition-opacity duration-150",
                                "group-hover/row:w-auto group-hover/row:opacity-100",
                                "group-has-focus-visible/row:w-auto group-has-focus-visible/row:opacity-100"
                            )}
                        >
                            <IconButton label="Edit" side="top" onClick={() => onEdit(item)}>
                                <PencilSimpleIcon className="size-3.5" />
                            </IconButton>
                            <IconButton label="Send now" side="top" onClick={() => onSendNow(item.id)}>
                                <ArrowUpIcon className="size-3.5" />
                            </IconButton>
                            <IconButton label="Remove" side="top" onClick={() => onCancel(item.id)}>
                                <XIcon className="size-3.5" />
                            </IconButton>
                        </span>
                        {at === 0 && queued.length > 1 && (
                            <button
                                type="button"
                                aria-expanded={open}
                                onClick={() => setExpanded(!open)}
                                className={cn(textButton, "text-muted tabular-nums")}
                            >
                                {open ? "Show less" : `${queued.length - 1} more`}
                                <CaretDownIcon
                                    className={cn("size-2.5 transition-transform duration-200", open && "rotate-180")}
                                />
                            </button>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}
