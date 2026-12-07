import { CopyIcon, FolderOpenIcon, GitForkIcon } from "@phosphor-icons/react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { isTauri, REVEAL_LABEL } from "@/lib/platform";
import type { Worktree } from "@/proto";
import { cardFooterButtonClassName, cardFooterClassName } from "@/ui/chip";

/** A footer item, at the height and size of the rows above. */
const footerItemClassName = cn(cardFooterButtonClassName, "h-7 text-[13px] hover:bg-hover");
/** The footer, its hairline across the card's inset. */
const footerClassName = cn(cardFooterClassName, "-mx-1 border-border/80 px-1");

/**
 * Under the branches of a new chat: on, the chat gets a worktree (a new
 * branch in a folder of its own) and the list above picks what it starts
 * from. The track and thumb are `Switch`'s at `sm`.
 */
export function WorktreeSwitch({
    checked,
    disabled,
    onChange
}: {
    checked: boolean;
    /** A worktree starts from a commit, and there isn't one yet. */
    disabled: boolean;
    onChange: (checked: boolean) => void;
}) {
    return (
        <div className={footerClassName}>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                disabled={disabled}
                // The search keeps the focus, and the arrow keys the list.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => onChange(!checked)}
                className={cn(footerItemClassName, "group/switch")}
            >
                <GitForkIcon className="size-3.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-left">New worktree</span>
                {disabled ? (
                    <span className="shrink-0 pr-1 text-[11px] text-muted">Needs a first commit</span>
                ) : (
                    <span
                        aria-hidden="true"
                        className={cn(
                            "mr-1 flex h-4 w-6 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ease-out",
                            checked ? "bg-accent" : "bg-hover group-hover/switch:bg-border"
                        )}
                    >
                        <span
                            className={cn(
                                "block size-3 rounded-full",
                                "transition-[translate,background-color] duration-150 ease-out motion-reduce:transition-none",
                                checked ? "translate-x-2 bg-accent-fg" : "bg-text"
                            )}
                        />
                    </span>
                )}
            </button>
        </div>
    );
}

/** A started chat's worktree, under its branches: what it branched from and its folder, with Copy and Reveal. */
export function WorktreeFooter({ worktree }: { worktree: Worktree }) {
    return (
        <div className={footerClassName}>
            <div className="flex flex-col gap-0.5 px-2 pt-1.5 pb-1.5 text-[13px]">
                <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate text-text">Worktree</span>
                    <span className="shrink-0 text-xs text-muted">from {worktree.base}</span>
                </span>
                <span className="truncate font-mono text-[11px] text-muted">{worktree.root}</span>
            </div>
            <button type="button" onClick={() => void copyText(worktree.path)} className={footerItemClassName}>
                <CopyIcon className="size-3.5 shrink-0 text-muted" />
                Copy path
            </button>
            <button
                type="button"
                disabled={!isTauri}
                onClick={() => void revealItemInDir(worktree.path).catch(() => {})}
                className={footerItemClassName}
            >
                <FolderOpenIcon className="size-3.5 shrink-0 text-muted" />
                {REVEAL_LABEL}
            </button>
        </div>
    );
}
