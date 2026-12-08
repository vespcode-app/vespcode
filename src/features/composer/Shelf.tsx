import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The tray behind the composer's top edge, which its foot is tucked under:
 * what the chat has to say before the next prompt (what the agent waits on, a
 * usage limit, a compaction due, the queue), as rows. Goes right before the `Composer`; hidden
 * while nothing is in it.
 *
 * Its sides are inset by the composer's corner radius (`--composer-radius`:
 * 23px as a capsule, 14px on two rows), so they rise from where the
 * composer's top edge runs straight rather than meeting its curved shoulders,
 * and follow it as it changes shape. Its own corners are the two-row box's.
 */
export function Shelf({ children }: { children: ReactNode }) {
    return (
        <div
            className={cn(
                "isolate mx-[23px] -mb-2.5 rounded-t-[14px] border border-border px-1 pt-1 pb-3.5 text-[13px] empty:hidden",
                "[&:has(+form[data-tall])]:mx-[14px]",
                // Opaque, for rows that stick while the rest scroll under them.
                "[--shelf:color-mix(in_srgb,var(--color-surface)_50%,var(--color-bg))] bg-(--shelf)",
                "transition-[margin,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] starting:opacity-0",
                "motion-reduce:transition-none"
            )}
        >
            {children}
        </div>
    );
}
