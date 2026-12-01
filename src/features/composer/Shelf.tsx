import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The tray behind the composer's top edge, which its foot is tucked under:
 * what the chat has to say before the next prompt (what the agent waits on, a
 * usage limit, the queue), as rows. Goes right before the `Composer`; hidden
 * while nothing is in it.
 */
export function Shelf({ children }: { children: ReactNode }) {
    return (
        <div
            className={cn(
                "isolate mx-3.5 -mb-5.5 rounded-t-2xl border border-border px-1 pt-1 pb-6.5 text-[13px] empty:hidden",
                "[--shelf:color-mix(in_srgb,var(--surface)_45%,var(--bg))] bg-(--shelf)",
                "transition-[opacity,translate] duration-200 ease-out starting:translate-y-2 starting:opacity-0"
            )}
        >
            {children}
        </div>
    );
}
