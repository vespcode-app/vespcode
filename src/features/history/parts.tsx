import { useState } from "react";
import { CheckIcon } from "@phosphor-icons/react";
import { useCopy } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import type { GitHistoryRef } from "@/proto";
import { Tooltip } from "@/ui";
import { describeRef, REF_KIND } from "./display";

/** The pieces the history and commit tabs share: pictures, ref badges, hashes. */

/** The author's GitHub picture, else their initial. */
export function AuthorAvatar({
    name,
    url,
    className
}: {
    name: string;
    url: string | undefined;
    className?: string;
}) {
    const [failed, setFailed] = useState(false);
    const initial = [...name.trim()][0]?.toUpperCase() ?? "?";
    return (
        <span
            className={cn(
                "inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full",
                "bg-hover text-[10px] font-medium text-muted ring-1 ring-border",
                className
            )}
        >
            {url && !failed ? (
                <img
                    src={url}
                    alt=""
                    className="size-full object-cover"
                    draggable={false}
                    onError={() => setFailed(true)}
                />
            ) : (
                initial
            )}
        </span>
    );
}

/** A branch, remote branch or tag. `current`: the checked-out branch, filled. */
export function RefBadge({ gitRef, current, className }: { gitRef: GitHistoryRef; current?: boolean; className?: string }) {
    const { className: kind, Icon } = REF_KIND[gitRef.kind];
    return (
        <Tooltip disableHoverablePopup>
            <Tooltip.Trigger
                delay={400}
                render={
                    <span
                        className={cn(
                            // An inset line, not a border: the badges' widths are reckoned without one (`graph.ts`).
                            "inline-flex h-[18px] min-w-0 max-w-28 shrink items-center gap-1 rounded-md px-1.5 text-[11px] leading-none",
                            "shadow-[inset_0_0_0_1px_var(--color-border)]",
                            current ? "bg-hover text-text" : kind,
                            className
                        )}
                    >
                        <Icon className={cn("size-2.5 shrink-0", !current && "opacity-80")} />
                        <span className="min-w-0 truncate">{gitRef.label}</span>
                    </span>
                }
            />
            <Tooltip.Content side="bottom">
                {describeRef(gitRef)}
                {current && " · checked out"}
            </Tooltip.Content>
        </Tooltip>
    );
}

/** A short hash that copies the full one. */
export function HashButton({ sha, className }: { sha: string; className?: string }) {
    const [copied, copy] = useCopy(1200);
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        aria-label="Copy the full hash"
                        onClick={(event) => {
                            event.stopPropagation();
                            copy(sha);
                        }}
                        className={cn(
                            "inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-xs outline-none",
                            "text-muted transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:bg-hover",
                            copied && "text-success hover:text-success",
                            className
                        )}
                    >
                        {copied && <CheckIcon className="size-3" weight="bold" />}
                        {sha.slice(0, 7)}
                    </button>
                }
            />
            <Tooltip.Content side="bottom">{copied ? "Copied" : "Copy the full hash"}</Tooltip.Content>
        </Tooltip>
    );
}
