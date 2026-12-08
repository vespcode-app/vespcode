import type { HarnessId, UsageWindow } from "@/proto";
import { HarnessMark } from "@/features/models/HarnessMark";
import type { DockUsageStyle } from "@/features/settings/types";
import { cn } from "@/lib/cn";
import { arc, circle } from "./ringPaths";
import { shownWindows, TONE_TEXT, usagePace, usageTone } from "./usage";

type Track = { d: string; width: number };

/**
 * Each style on a 16-unit grid: its tracks, the short window's first, and how
 * much of the box the mark takes.
 */
const SHAPES: Record<DockUsageStyle, { tracks: readonly Track[]; mark: string }> = {
    single: { tracks: [{ d: circle(8, 8, 6.8), width: 1.4 }], mark: "43%" },
    // Two halves that both fill from the bottom up, side by side like a pair of gauges.
    split: {
        tracks: [
            { d: arc(8, 8, 6.8, 102, 258), width: 1.4 },
            { d: arc(8, 8, 6.8, 78, -78, false), width: 1.4 }
        ],
        mark: "43%"
    },
    concentric: {
        tracks: [
            { d: circle(8, 8, 7.1), width: 1.3 },
            { d: circle(8, 8, 5), width: 1.3 }
        ],
        mark: "36%"
    }
};

/**
 * A provider's mark ringed by its plan's usage, as `style` draws it: each
 * window's used part in its tone and, fainter ahead of it, where it's heading
 * by its reset at the pace so far. At a limit the mark dims. `stale`: an old
 * reading, muted and without the pace. Sized by `className` (the dock's 28px
 * by default); the rings scale with it.
 */
export function UsageGlyph({
    style: chosen,
    harness,
    windows,
    stale = false,
    now,
    className = "size-7"
}: {
    style: DockUsageStyle;
    harness: HarnessId;
    windows: UsageWindow[] | null | undefined;
    stale?: boolean;
    now: number;
    className?: string;
}) {
    const { style, shown } = shownWindows(windows, chosen);
    const shape = SHAPES[style];
    const blocked = !stale && shown.some((w) => w.used >= 1);
    return (
        <span className={cn("relative flex shrink-0 items-center justify-center", className)}>
            <svg viewBox="0 0 16 16" className="absolute inset-0 size-full" aria-hidden="true">
                {shape.tracks.map((track, i) => (
                    <Meter key={`${style}-${i}`} track={track} window={shown[i]} stale={stale} now={now} />
                ))}
            </svg>
            <span
                style={{ width: shape.mark, height: shape.mark }}
                className={cn("flex transition-opacity duration-300", blocked && "opacity-45")}
            >
                <HarnessMark harness={harness} className="size-full" />
            </span>
        </span>
    );
}

/** A dim track and, over it, the window's projected end faintly and its used part. */
function Meter({
    track,
    window,
    stale,
    now
}: {
    track: Track;
    window: UsageWindow | undefined;
    stale: boolean;
    now: number;
}) {
    const used = Math.min(window?.used ?? 0, 1);
    const pace = window && !stale ? usagePace(window, now) : undefined;
    const ahead = pace ? Math.min(pace.end, 1) : 0;
    const tone = stale || !window ? "text-muted" : TONE_TEXT[usageTone(window, now)];
    const part = (fraction: number, className?: string) => (
        <path
            d={track.d}
            stroke="currentColor"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={1 - fraction}
            className={cn(
                "transition-[stroke-dashoffset,color] duration-500 ease-out motion-reduce:transition-none",
                className
            )}
        />
    );
    return (
        <g fill="none" strokeWidth={track.width} strokeLinecap="round" className={tone}>
            <path d={track.d} className="stroke-border" />
            {ahead > used && part(ahead, "opacity-30")}
            {used > 0 && part(used)}
        </g>
    );
}
