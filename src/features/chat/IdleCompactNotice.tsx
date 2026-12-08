import { ArrowsInLineVerticalIcon, StackIcon } from "@phosphor-icons/react";
import {
    shelfGlyphClassName,
    shelfRowClassName,
    shelfSectionClassName,
    shelfTextButtonClassName
} from "@/features/composer";
import { cn } from "@/lib/cn";
import { formatTokens } from "@/lib/format";
import { timeAgo } from "@/lib/time";

/**
 * A row on the composer's shelf, back in a big Claude chat after its prompt
 * cache expired: the next prompt would re-read the whole conversation at
 * full price, so it compacts first. The button keeps the full history for
 * that prompt instead (its icon and button amber: that's the costly way),
 * or goes back.
 */
export function IdleCompactNotice({
    tokens,
    idleSince,
    now,
    compactFirst,
    onChange
}: {
    tokens: number;
    /** Epoch millis of the chat's last message. */
    idleSince: number;
    now: number;
    /** The next prompt compacts first; false keeps the full history. */
    compactFirst: boolean;
    onChange: (compactFirst: boolean) => void;
}) {
    const Icon = compactFirst ? ArrowsInLineVerticalIcon : StackIcon;
    const size = formatTokens(tokens);
    return (
        <div className={cn(shelfSectionClassName, "@container")}>
            <div role="status" className={shelfRowClassName}>
                <span className={cn(shelfGlyphClassName, !compactFirst && "text-warning")}>
                    <Icon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="truncate text-text">
                        {compactFirst ? "Next prompt compacts first" : `Next prompt re-reads all ${size}`}
                    </span>
                    {/* Room permitting: what's at stake. */}
                    <span className="hidden shrink-0 text-xs text-muted tabular-nums @md:inline">
                        {compactFirst ? `${size} tokens` : "uncached"} · idle {timeAgo(idleSince, now)}
                    </span>
                </span>
                <button
                    type="button"
                    onClick={() => onChange(!compactFirst)}
                    className={cn(
                        shelfTextButtonClassName,
                        compactFirst
                            ? "text-muted"
                            : "text-warning hover:bg-warning/10 hover:text-warning focus-visible:bg-warning/10 focus-visible:text-warning"
                    )}
                >
                    {compactFirst ? "Keep full history" : "Compact first"}
                </button>
            </div>
        </div>
    );
}
