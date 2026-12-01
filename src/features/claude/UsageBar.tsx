import type { UsageWindow } from "@/proto";
import { cn } from "@/lib/cn";
import { TONE_BG, usagePace, usageTone } from "./usage";

/**
 * How much of a window is used and, fainter, how much will be by its reset at
 * the pace so far. `stale`: an old reading, drawn muted and without the pace.
 */
export function UsageBar({
    window,
    now,
    stale = false,
    className
}: {
    window: UsageWindow;
    now: number;
    stale?: boolean;
    className?: string;
}) {
    const pace = stale ? undefined : usagePace(window, now);
    const fill = cn(
        "absolute inset-y-0 left-0 rounded-full transition-[width,background-color] duration-300",
        stale ? "bg-muted" : TONE_BG[usageTone(window, now)]
    );
    return (
        <div className={cn("relative h-1.5 overflow-hidden rounded-full bg-border", className)}>
            {pace && <div className={cn(fill, "opacity-30")} style={{ width: width(pace.end) }} />}
            <div className={fill} style={{ width: width(window.used) }} />
        </div>
    );
}

const width = (fraction: number) => `${Math.min(fraction, 1) * 100}%`;
