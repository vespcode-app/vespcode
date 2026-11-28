import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

/** How far the pointer moves before a press on a project's header becomes a drag, in px. */
const DRAG_SLOP = 4;

/**
 * Press-and-drag reordering of the sidebar's projects (the `[data-project]`
 * sections in `list`, each naming its path): past `DRAG_SLOP` the pressed one
 * takes the place of each project whose middle the pointer crosses, live.
 * `onDrag` hears which one is being dragged. Pointer events, as for tabs
 * (`useTabDrag`). The click that ends a drag doesn't reach the header.
 */
export function useProjectDrag(
    list: RefObject<HTMLElement | null>,
    order: string[],
    reorder: (paths: string[]) => void,
    onDrag: (path: string | null) => void
) {
    return (event: ReactPointerEvent<HTMLElement>, path: string) => {
        if (event.button !== 0 || (event.target as Element).closest("input")) return;
        const startY = event.clientY;
        let current = order;
        let dragging = false;

        const onMove = (pointer: PointerEvent) => {
            if (!dragging && Math.abs(pointer.clientY - startY) < DRAG_SLOP) return;
            if (!dragging) {
                dragging = true;
                onDrag(path);
            }
            const from = current.indexOf(path);
            let to = from;
            const slots = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-project]") ?? []);
            for (const slot of slots) {
                const index = current.indexOf(slot.dataset.project ?? "");
                if (index < 0 || index === from) continue;
                const rect = slot.getBoundingClientRect();
                const middle = rect.top + rect.height / 2;
                if (index > from && pointer.clientY > middle) to = Math.max(to, index);
                if (index < from && pointer.clientY < middle) to = Math.min(to, index);
            }
            if (to === from) return;
            const next = current.filter((p) => p !== path);
            next.splice(to, 0, path);
            current = next;
            reorder(next);
        };
        const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            if (!dragging) return;
            onDrag(null);
            const swallow = (click: MouseEvent) => {
                click.stopPropagation();
                click.preventDefault();
            };
            window.addEventListener("click", swallow, { capture: true, once: true });
            window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
    };
}
