import { cn } from "@/lib/cn";

/** A Base UI part's `className`: a string, or one picked from its state. */
type ClassName<State> = string | ((state: State) => string | undefined) | undefined;

/** `className` after `base`, for a Base UI part, whichever form it comes in. */
export function withBase<State>(base: string, className: ClassName<State>) {
    return (state: State) => cn(base, typeof className === "function" ? className(state) : className);
}

/**
 * The square icon-only button the chrome is full of — the top bar's toggles,
 * window controls, panel and modal headers, row actions. One recipe, so a
 * button in one bar hovers, presses and dims exactly like its neighbour in the
 * next. The glyph is the caller's (`size-3.5`, or `size-4` in the top bar).
 */
export const iconButtonClassName = cn(
    "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted outline-none",
    "transition-colors duration-150",
    "hover:bg-hover hover:text-text active:bg-hover",
    "focus-visible:bg-hover focus-visible:text-text",
    "data-[popup-open]:bg-hover data-[popup-open]:text-text",
    "disabled:pointer-events-none disabled:opacity-50"
);

/**
 * A popup's arrow: a bordered square rotated 45° and centred on the popup's
 * edge, clipped to the half that sticks out, so its border joins the popup's
 * border seamlessly. The fill is the popup's.
 */
export const popupArrowClassName = cn(
    "size-2.5 rotate-45 border border-border",
    "data-[side=top]:-bottom-1.25 data-[side=top]:[clip-path:polygon(100%_0,100%_100%,0_100%)]",
    "data-[side=bottom]:-top-1.25 data-[side=bottom]:[clip-path:polygon(0_0,100%_0,0_100%)]",
    "data-[side=left]:-right-1.25 data-[side=left]:[clip-path:polygon(0_0,100%_0,100%_100%)]",
    "data-[side=right]:-left-1.25 data-[side=right]:[clip-path:polygon(0_0,100%_100%,0_100%)]",
    // Logical sides (assumes LTR)
    "data-[side=inline-start]:-right-1.25 data-[side=inline-start]:[clip-path:polygon(0_0,100%_0,100%_100%)]",
    "data-[side=inline-end]:-left-1.25 data-[side=inline-end]:[clip-path:polygon(0_0,100%_100%,0_100%)]"
);
