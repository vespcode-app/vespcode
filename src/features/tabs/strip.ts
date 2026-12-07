import {
    useEffect,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent as ReactPointerEvent,
    type RefObject
} from "react";
import { cn } from "@/lib/cn";

/*
 * Browser-like tab strips: the top bar's chats and the tabs panel's head.
 */

/** How far the pointer moves before a press on a tab becomes a drag, in px. */
const DRAG_SLOP = 4;

/**
 * A top bar tab, in a strip reaching 3px past the bar into the inset box
 * (`TabStrip`). Its shape is `before:`, under its content: on the shown tab
 * the work plane's colour, outlined, down over the box's top edge so the two
 * read as one (3px, as 1px leaves a seam at 125%/150% scale); on a hovered one
 * the hover fill, stopping at that edge. Only the hover fades in, so the
 * last shown tab doesn't fade out in the hover colour.
 *
 * `after:` is the hairline in the gap before it, gone next to the shown or a
 * hovered tab. Content sits on the bar's middle: 3 + (34 − 6) / 2 = 17.
 */
export const tabClassName = (active: boolean) =>
    cn(
        "group/tab pointer-events-auto relative isolate flex h-[34px] shrink cursor-default items-center rounded-t-lg pr-1 pb-1.5 pl-2.5 text-xs outline-none",
        "transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-muted/50",
        "before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:-z-10 before:rounded-t-lg",
        "after:pointer-events-none after:absolute after:top-[7px] after:-left-[5px] after:h-3.5 after:w-px after:bg-border",
        "after:transition-opacity after:duration-150 first:after:hidden hover:after:opacity-0",
        "[[aria-selected=true]+&]:after:opacity-0 [[role=tab]:hover+&]:after:opacity-0",
        active
            ? "text-text after:opacity-0 before:bottom-0.5 before:border-x before:border-t before:border-border before:bg-bg"
            : cn(
                  "text-muted before:bottom-[3px] before:bg-hover/60 before:opacity-0",
                  "hover:text-text hover:before:opacity-100 hover:before:transition-opacity hover:before:duration-150",
                  "data-[popup-open]:text-text data-[popup-open]:before:opacity-100"
              )
    );

/** A tab's ×, always there on the shown tab (or when `shown`), else on hover. Mark it `data-tab-close`. */
export const tabCloseClassName = (shown: boolean) =>
    cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted outline-none",
        "transition-[color,background-color,opacity] duration-150 hover:bg-hover hover:text-text",
        shown ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100"
    );

/**
 * A tab's presses: a press shows it (one on its × closes instead) and may
 * start a drag; Enter or Space shows it; a middle-click closes it, when it
 * can be closed.
 */
export function tabPressProps({
    select,
    close,
    onPointerDown
}: {
    select: () => void;
    close?: () => void;
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
    return {
        onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
            if (event.button !== 0) return;
            if ((event.target as Element).closest("[data-tab-close]")) return;
            select();
            onPointerDown(event);
        },
        onKeyDown: (event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") select();
        },
        onAuxClick: (event: MouseEvent) => {
            if (event.button === 1) close?.();
        },
        // Middle-click would otherwise start autoscroll.
        onMouseDown: (event: MouseEvent) => {
            if (event.button === 1) event.preventDefault();
        }
    };
}

/**
 * Press-and-drag reordering for a strip's `[role=tab]`s: past `DRAG_SLOP` the
 * pressed tab moves to whichever slot the pointer is over, live. Pointer
 * events, since the webview's HTML drag and drop is the window's file drop on
 * Windows.
 */
export function useTabDrag(scroller: RefObject<HTMLElement | null>, move: (from: number, to: number) => void) {
    return (event: ReactPointerEvent<HTMLElement>, index: number) => {
        if (event.button !== 0) return;
        const target = event.currentTarget;
        const startX = event.clientX;
        let from = index;
        let dragging = false;

        const onMove = (pointer: PointerEvent) => {
            if (!dragging && Math.abs(pointer.clientX - startX) < DRAG_SLOP) return;
            if (!dragging) {
                dragging = true;
                target.setPointerCapture(pointer.pointerId);
            }
            const slots = Array.from(scroller.current?.querySelectorAll<HTMLElement>("[role=tab]") ?? []);
            const to = slots.findIndex((slot) => {
                const rect = slot.getBoundingClientRect();
                return pointer.clientX >= rect.left && pointer.clientX < rect.right;
            });
            if (to >= 0 && to !== from) {
                move(from, to);
                from = to;
            }
        };
        const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
    };
}

/** The wheel scrolls `scroller` sideways; non-passive so the page doesn't scroll too. */
export function useSidewaysWheel(scroller: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const el = scroller.current;
        if (!el) return;
        const onWheel = (event: WheelEvent) => {
            if (el.scrollWidth <= el.clientWidth || event.deltaX !== 0) return;
            event.preventDefault();
            el.scrollLeft += event.deltaY;
        };
        el.addEventListener("wheel", onWheel, { passive: false });
        return () => el.removeEventListener("wheel", onWheel);
    }, [scroller]);
}

/**
 * The strip's `[data-tab-active]` tab scrolls into view, and stays there as
 * the strip narrows; again whenever `key` (what's shown, how many tabs) changes.
 */
export function useRevealActive(scroller: RefObject<HTMLElement | null>, key: string) {
    useEffect(() => {
        const root = scroller.current;
        if (!root) return;
        const reveal = () =>
            root
                .querySelector<HTMLElement>("[data-tab-active]")
                ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        reveal();
        const observer = new ResizeObserver(reveal);
        // The tabs too: they can shrink while the strip keeps its width.
        for (const el of [root, ...Array.from(root.children)]) observer.observe(el);
        return () => observer.disconnect();
    }, [scroller, key]);
}
