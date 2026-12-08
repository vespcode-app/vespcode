import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Message } from "@/proto";
import { cn } from "@/lib/cn";
import { useChatPane } from "@/features/chats/pane";
import { useShortcut } from "@/keybindings";
import { FindBar } from "./FindBar";
import { useTranscriptFind } from "./find";
import { laneClassName } from "./Lane";
import { FindNeedle } from "./transcript/context";
import { Minimap } from "./transcript/Minimap";
import { minimapItems, type MinimapItem } from "./transcript/minimapItems";
import { places, type Place } from "./places";

/** How close to the end counts as following it, in px. */
const FOLLOW_SLACK = 48;


/** Lights the minimap's ticks of the turns `lit`, and only those; touches only the ticks that change. */
function light(ticks: ReadonlyMap<string, HTMLSpanElement>, lit: ReadonlySet<string>) {
    for (const [id, tick] of ticks) {
        const inView = String(lit.has(id));
        if (tick.dataset.inView !== inView) tick.dataset.inView = inView;
    }
}

function placeIn(scroller: HTMLElement, content: HTMLElement): Place | null {
    const top = scroller.getBoundingClientRect().top;
    const block = [...content.children].findIndex((el) => el.getBoundingClientRect().bottom > top);
    if (block < 0) return null;
    return { block, offset: top - content.children[block].getBoundingClientRect().top };
}

/** Scrolls to `place`, or to its block's end if that's shorter than it by now (a turn's work folds once it ends). */
function scrollToPlace(scroller: HTMLElement, content: HTMLElement, place: Place) {
    const rect = content.children[place.block]?.getBoundingClientRect();
    if (!rect) return;
    const view = scroller.getBoundingClientRect();
    const offset = place.offset < rect.height ? place.offset : Math.max(0, rect.height - view.height);
    scroller.scrollTop += rect.top + offset - view.top;
}

/**
 * The transcript's scroller: messages down the lane, its scrollbar kept
 * clear of it. While scrolled to the end it stays there as the content grows
 * or the view is resized.
 * Given `id`, one left scrolled elsewhere comes back there when next shown.
 * Given `minimap`, its prompts run as ticks down the left edge. The find
 * shortcut opens find-in-chat over its top right corner.
 */
export function TranscriptScroller({
    id,
    minimap,
    partial = false,
    children
}: {
    /** The thread shown; a scroller keeps the one it mounted with (key it by this). */
    id?: string;
    minimap?: Message[];
    /** Its older blocks are still to come: a place among them wouldn't hold once they do, so none is kept. */
    partial?: boolean;
    children?: ReactNode;
}) {
    const scrollerRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const pinnedRef = useRef(true);
    const partialRef = useRef(partial);
    useLayoutEffect(() => {
        partialRef.current = partial;
    }, [partial]);
    // The place come back to and the scroll position that put it there, held
    // until something scrolls or it's at the end: blocks above can still change height (prompts
    // collapse, images load).
    const heldRef = useRef<{ place: Place; top: number } | null>(null);

    const holdPlace = useCallback((place: Place) => {
        const scroller = scrollerRef.current;
        const content = contentRef.current;
        if (!scroller || !content) return;
        scrollToPlace(scroller, content, place);
        heldRef.current = { place, top: scroller.scrollTop };
    }, []);

    // Before following: a place come back to isn't at the end.
    useLayoutEffect(() => {
        const scroller = scrollerRef.current;
        const content = contentRef.current;
        if (!id || !scroller || !content) return;
        const left = places.get(id);
        if (left) {
            pinnedRef.current = false;
            holdPlace(left);
        }
        return () => {
            if (pinnedRef.current || partialRef.current) {
                places.delete(id);
                return;
            }
            const place = heldRef.current?.place ?? placeIn(scroller, content);
            if (place) places.set(id, place);
        };
    }, [id, holdPlace]);

    const find = useTranscriptFind(scrollerRef, contentRef, pinnedRef);
    useShortcut("findInChat", find.start, useChatPane().focused);

    const items = useMemo(() => (minimap ? minimapItems(minimap) : []), [minimap]);
    const [ticks] = useState(() => new Map<string, HTMLSpanElement>());

    // The turns' blocks (`[data-turn]`, among the content's own children),
    // in order; found again only once the children change.
    const turnsRef = useRef<HTMLElement[] | null>(null);

    // Lights the ticks whose turns are on screen: a turn runs from its
    // prompt to the next one. Written straight onto the ticks, not rendered.
    // Turns are in order down the page, so only those around the view are measured.
    const markInView = useCallback(() => {
        const el = scrollerRef.current;
        const content = contentRef.current;
        if (!el || !content || ticks.size === 0) return;
        const turns = (turnsRef.current ??= [...content.children].filter(
            (child): child is HTMLElement => child instanceof HTMLElement && !!child.dataset.turn
        ));
        const view = el.getBoundingClientRect();
        const contentBottom = content.getBoundingClientRect().bottom;
        const bottom = (i: number) => turns[i + 1]?.getBoundingClientRect().top ?? contentBottom;
        // The first turn that ends below the view's top.
        let lo = 0;
        let hi = turns.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (bottom(mid) > view.top) hi = mid;
            else lo = mid + 1;
        }
        const lit = new Set<string>();
        for (let i = lo; i < turns.length && turns[i]!.getBoundingClientRect().top < view.bottom; i++) {
            lit.add(turns[i]!.dataset.turn!);
        }
        light(ticks, lit);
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
        // Following the end: as the content grows (a reply streams, older
        // messages come in) or the view is resized, at the end it stays
        // there. Told after layout, so it costs no layout of its own.
        const observer = new ResizeObserver(() => {
            if (pinnedRef.current) el.scrollTop = el.scrollHeight;
            if (heldRef.current) holdPlace(heldRef.current.place);
            scheduleMark();
        });
        observer.observe(el);
        observer.observe(content);
        const children = new MutationObserver(() => {
            turnsRef.current = null;
            scheduleMark();
        });
        children.observe(content, { childList: true });
        return () => {
            observer.disconnect();
            children.disconnect();
            cancelAnimationFrame(frame.current);
        };
    }, [scheduleMark, holdPlace]);
    useEffect(scheduleMark, [items, scheduleMark]);

    const jumpTo = (item: MinimapItem) => {
        const el = scrollerRef.current;
        const turn = el?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(item.id)}"]`);
        if (!el || !turn) return;
        const top = turn.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 24;
        // Unpinned so streaming doesn't pull it away; reaching the bottom pins again.
        pinnedRef.current = false;
        heldRef.current = null;
        el.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    };

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <div
                ref={scrollerRef}
                onScroll={(e) => {
                    const el = e.currentTarget;
                    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_SLACK;
                    const held = heldRef.current;
                    if (held && (pinnedRef.current || Math.abs(el.scrollTop - held.top) > 1)) heldRef.current = null;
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
