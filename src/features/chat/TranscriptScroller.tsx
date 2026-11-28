import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Message } from "@/proto";
import { cn } from "@/lib/cn";
import { useShortcut } from "@/keybindings";
import { FindBar } from "./FindBar";
import { useTranscriptFind } from "./find";
import { laneClassName } from "./Lane";
import { FindNeedle } from "./transcript/context";
import { Minimap } from "./transcript/Minimap";
import { minimapItems, type MinimapItem } from "./transcript/minimapItems";

/** How close to the end counts as following it, in px. */
const FOLLOW_SLACK = 48;

/**
 * The transcript's scroller: messages down the lane, its scrollbar kept
 * clear of it. While scrolled to the end it stays there as `follow` changes.
 * Given `minimap`, its prompts run as ticks down the left edge. The find
 * shortcut opens find-in-chat over its top right corner.
 */
export function TranscriptScroller({
    follow,
    minimap,
    children
}: {
    follow?: unknown;
    minimap?: Message[];
    children?: ReactNode;
}) {
    const scrollerRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const pinnedRef = useRef(true);

    useLayoutEffect(() => {
        const scroller = scrollerRef.current;
        if (scroller && pinnedRef.current) scroller.scrollTop = scroller.scrollHeight;
    }, [follow]);

    const find = useTranscriptFind(scrollerRef, contentRef, pinnedRef);
    useShortcut("findInChat", find.start);

    const items = useMemo(() => (minimap ? minimapItems(minimap) : []), [minimap]);
    const [ticks] = useState(() => new Map<string, HTMLSpanElement>());

    // Lights the ticks whose turns are on screen: a turn runs from its
    // prompt to the next one. Written straight onto the ticks, not rendered.
    const markInView = useCallback(() => {
        const el = scrollerRef.current;
        if (!el || ticks.size === 0) return;
        const view = el.getBoundingClientRect();
        const turns = [...el.querySelectorAll<HTMLElement>("[data-turn]")];
        const contentBottom = contentRef.current?.getBoundingClientRect().bottom ?? view.bottom;
        turns.forEach((turn, i) => {
            const top = turn.getBoundingClientRect().top;
            const bottom = turns[i + 1]?.getBoundingClientRect().top ?? contentBottom;
            const tick = ticks.get(turn.dataset.turn ?? "");
            if (tick) tick.dataset.inView = String(bottom > view.top && top < view.bottom);
        });
    }, [ticks]);

    const frame = useRef(0);
    const scheduleMark = useCallback(() => {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(markInView);
    }, [markInView]);

    useEffect(() => {
        const el = scrollerRef.current;
        const content = contentRef.current;
        if (!el || !content) return;
        const observer = new ResizeObserver(scheduleMark);
        observer.observe(el);
        observer.observe(content);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame.current);
        };
    }, [scheduleMark]);
    useEffect(scheduleMark, [items, scheduleMark]);

    const jumpTo = (item: MinimapItem) => {
        const el = scrollerRef.current;
        const turn = el?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(item.id)}"]`);
        if (!el || !turn) return;
        const top = turn.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 24;
        // Unpinned so streaming doesn't pull it away; reaching the bottom pins again.
        pinnedRef.current = false;
        el.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    };

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <div
                ref={scrollerRef}
                onScroll={(e) => {
                    const el = e.currentTarget;
                    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK;
                    scheduleMark();
                }}
                className="min-h-0 flex-1 overflow-y-auto px-6 [scrollbar-gutter:stable_both-edges]"
            >
                <div
                    ref={contentRef}
                    className={cn(
                        laneClassName,
                        "flex flex-col gap-5 py-6 compact:gap-3 compact:py-4",
                        // Room for the find bar, so it never covers the first prompt.
                        find.open && "pt-14 compact:pt-14"
                    )}
                >
                    <FindNeedle value={find.needle}>{children}</FindNeedle>
                </div>
            </div>
            {find.open && <FindBar find={find} />}
            {minimap && (
                <Minimap
                    items={items}
                    ticks={ticks}
                    onSelect={jumpTo}
                    onWheel={(deltaY) => scrollerRef.current?.scrollBy({ top: deltaY })}
                />
            )}
        </div>
    );
}
