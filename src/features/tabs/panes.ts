import { useMemo } from "react";
import { PANE_MIN_WIDTH, usePanelLayout } from "@/layout/store";
import { splitOf, useTabsStore, type Split } from "./store";

/**
 * The main column's panes: the shown tab, or the tabs side by side with it
 * (a `Split`), as many as there's room for.
 */

/** A shown tab and its pane's width, in px. */
export type Pane = { tabId: string; width: number };

/** Divides `width` by `sizes`, no part under `PANE_MIN_WIDTH`; `width` has room for that. */
function divide(sizes: number[], width: number): number[] {
    const out = sizes.map(() => PANE_MIN_WIDTH);
    let open = sizes.map((_, i) => i);
    let room = width;
    for (;;) {
        const total = open.reduce((sum, i) => sum + sizes[i], 0);
        const part = (i: number) => (total > 0 ? (room * sizes[i]) / total : room / open.length);
        // A part that would be too narrow takes its minimum from the others.
        const narrow = open.filter((i) => part(i) < PANE_MIN_WIDTH);
        if (narrow.length === 0 || narrow.length === open.length) {
            for (const i of open) out[i] = part(i);
            return out;
        }
        open = open.filter((i) => !narrow.includes(i));
        room -= narrow.length * PANE_MIN_WIDTH;
    }
}

/** The panes `mainWidth` has room for. Short of it, those nearest the shown tab, itself always. */
function panesOf(activeId: string, split: Split | undefined, mainWidth: number): Pane[] {
    if (!split) return [{ tabId: activeId, width: mainWidth }];
    const count = Math.max(1, Math.min(split.ids.length, Math.floor(mainWidth / PANE_MIN_WIDTH)));
    const start = Math.max(0, split.ids.indexOf(activeId) - count + 1);
    const widths = divide(split.sizes.slice(start, start + count), mainWidth);
    return widths.map((width, i) => ({ tabId: split.ids[start + i], width }));
}

/** The panes shown now, left to right. */
export function usePanes(): Pane[] {
    const activeId = useTabsStore((s) => s.activeId);
    const split = useTabsStore((s) => splitOf(s.splits, s.activeId));
    const { mainWidth } = usePanelLayout();
    return useMemo(() => panesOf(activeId, split, mainWidth), [activeId, split, mainWidth]);
}

/** The chats on screen (null: the new-chat view), and whether one is. */
export function useShownChats(): ReadonlySet<string | null> {
    const panes = usePanes();
    const tabs = useTabsStore((s) => s.tabs);
    // A string, so what doesn't change which chats are shown keeps the set.
    const key = panes.map((p) => tabs.find((t) => t.id === p.tabId)?.chatId ?? "").join("\n");
    return useMemo(() => new Set(key.split("\n").map((id) => id || null)), [key]);
}
