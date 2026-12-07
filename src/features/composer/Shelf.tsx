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
                "isolate mx-3 -mb-2.5 rounded-t-lg border border-border bg-surface/50 px-1 pt-1 pb-3.5 text-[13px] empty:hidden",
                "transition-opacity duration-150 ease-out starting:opacity-0"
            )}
        >
            {children}
        </div>
    );
}
