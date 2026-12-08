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
 * A tab, in either strip: a 28px pill, muted, the shown one on `bg-hover`, a
 * hovered one (or one with its menu open) on a fainter fill. Width and type
 * size are the strip's own.
 */
export const tabClassName = (active: boolean) =>
    cn(
        "group/tab relative flex h-7 cursor-default items-center rounded-md pr-1 pl-2 outline-none",
        "transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-muted/50",
        active
            ? "bg-hover text-text"
            : "text-muted hover:bg-hover/60 hover:text-text data-[popup-open]:bg-hover/60 data-[popup-open]:text-text"
    );

/**
 * A tab's ×, always there on the shown tab (or when `shown`), else on hover;
 * on the shown tab's `bg-hover` its own hover takes a step more. Mark it
 * `data-tab-close`.
 */
export const tabCloseClassName = (shown: boolean) =>
    cn(
        "inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted outline-none",
        "transition-[color,background-color,opacity] duration-150 hover:bg-hover hover:text-text",
        "group-data-[tab-active]/tab:hover:bg-border/70",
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
