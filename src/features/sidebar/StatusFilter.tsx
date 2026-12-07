import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { activeFilter, present, useStatuses } from "./groups";
import { STATUS, type LiveStatus } from "./status";
import { useSidebarStore } from "./store";

const WORDS: Record<LiveStatus, string> = {
    asking: "needs you",
    working: "working",
    unread: "unread"
};

/**
 * What's going on across every project, in a line of plain text: how many
 * chats need the user, are working, or have unread replies. Each count is a
 * toggle that narrows the list to those chats. Gone while every chat is idle.
 */
export function StatusFilter() {
    const { counts } = useStatuses();
    const picked = useSidebarStore((s) => s.filter);
    const setFilter = useSidebarStore((s) => s.setFilter);
    const filter = activeFilter(picked, counts);

    // Its last chat settled: don't come back on when another gets the status.
    useEffect(() => {
        if (picked && !filter) setFilter(null);
    }, [picked, filter, setFilter]);

    const shown = present(counts);
    if (!shown.length) return null;

    return (
        <div role="group" aria-label="Show only" className="flex shrink-0 flex-wrap gap-x-3 gap-y-1 px-3 pt-1.5 pb-1.5">
            {shown.map((status) => (
                <button
                    key={status}
                    type="button"
                    aria-pressed={filter === status}
                    onClick={() => setFilter(filter === status ? null : status)}
                    className={cn(
                        "flex h-5 items-center gap-1.5 rounded-sm text-xs outline-none",
                        "transition-colors duration-150 hover:text-text focus-visible:text-text",
                        "focus-visible:ring-1 focus-visible:ring-muted/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                        filter === status ? "text-text" : "text-muted"
                    )}
                >
                    <span className={cn("size-1.5 shrink-0 rounded-full", STATUS[status].className)} />
                    <span
                        className={cn(
                            "tabular-nums",
                            // Picked: the list shows only these.
                            filter === status && "underline decoration-muted/60 underline-offset-4"
                        )}
                    >
                        {counts[status]} {WORDS[status]}
                    </span>
                </button>
            ))}
        </div>
    );
}
