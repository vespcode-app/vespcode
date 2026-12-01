import type { DockUsageStyle } from "@/features/settings/types";
import { arc, circle } from "./ringPaths";

/** Each two-window style in small: the short window's part, then the long one's. */
const PARTS: Record<Exclude<DockUsageStyle, "single">, readonly [string, string]> = {
    split: [arc(6, 6, 4.6, 110, 250), arc(6, 6, 4.6, 290, 430)],
    concentric: [circle(6, 6, 5), circle(6, 6, 2.1)],
    twin: [circle(2.9, 6, 1.9), circle(9.1, 6, 1.9)],
    badge: [circle(4.8, 4.8, 3.8), circle(10, 10, 1.2)]
};

/** The dock's rings in small, with the `lit` window's part standing out: which ring is whose. */
export function RingKey({ style, lit }: { style: DockUsageStyle; lit: "short" | "long" }) {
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
