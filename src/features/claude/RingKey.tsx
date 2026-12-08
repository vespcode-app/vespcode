import type { DockUsageStyle } from "@/features/settings/types";
import { arc, circle } from "./ringPaths";
import { knownRingStyle } from "./usage";

/** Each two-window style in small, as `UsageGlyph` draws it: the short window's part, then the long one's. */
const PARTS: Record<Exclude<DockUsageStyle, "single">, readonly [string, string]> = {
    split: [arc(6, 6, 4.6, 105, 255), arc(6, 6, 4.6, 75, -75, false)],
    concentric: [circle(6, 6, 5), circle(6, 6, 2.1)]
};

/** The dock's rings in small, with the `lit` window's part standing out: which ring is whose. */
export function RingKey({ style: stored, lit }: { style: DockUsageStyle; lit: "short" | "long" }) {
    const style = knownRingStyle(stored);
    if (style === "single") return null;
    const [short, long] = PARTS[style];
    const [on, off] = lit === "short" ? [short, long] : [long, short];
    return (
        <svg
            viewBox="0 0 12 12"
            fill="none"
            strokeWidth={style === "split" ? 1.8 : 1.4}
            strokeLinecap="round"
            aria-hidden="true"
            className="size-3 shrink-0"
        >
            <path d={off} className="stroke-muted/35" />
            <path d={on} className="stroke-text" />
        </svg>
    );
}
