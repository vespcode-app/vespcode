import type { ReactNode, Ref } from "react";

/**
 * The column the transcript and the composer share: centred, at most
 * `--lane-width` (Settings › Chats › Width, set on `ChatView`'s root; 48rem
 * without), inside the pane's `px-6`. Beside open panels it narrows with
 * the main column, which the layout keeps at least `MAIN_MIN_WIDTH` wide.
 */
export const laneClassName = "mx-auto w-full max-w-[var(--lane-width,48rem)]";

/** Under the transcript (or the heading), in the lane: the composer, or what stands in its place. */
export function LaneFooter({ ref, children }: { ref?: Ref<HTMLDivElement>; children?: ReactNode }) {
    return (
        <div ref={ref} className="shrink-0 px-6 pb-3">
            <div className={laneClassName}>{children}</div>
        </div>
    );
}
