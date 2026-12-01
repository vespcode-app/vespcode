import { CheckIcon, CircleIcon, CircleNotchIcon } from "@phosphor-icons/react";
import type { TodoItem } from "@/proto";
import { cn } from "@/lib/cn";

/** An agent's todo list; `live`, the item being worked on spins. */
export function TodoList({
    items,
    live,
    className
}: {
    items: readonly TodoItem[];
    live?: boolean;
    className?: string;
}) {
    return (
        <ul className={cn("flex flex-col", className)}>
            {items.map((item, i) => (
                <li key={i} className="flex items-start gap-2">
                    {item.status === "completed" ? (
                        <CheckIcon aria-label="Done" className="mt-0.5 size-3 shrink-0 text-success" weight="bold" />
                    ) : item.status === "inProgress" ? (
                        <CircleNotchIcon
                            aria-label="In progress"
                            className={cn("mt-0.5 size-3 shrink-0 text-text/80", live && "animate-spin motion-reduce:animate-none")}
                            weight="bold"
                        />
                    ) : (
                        <CircleIcon aria-label="To do" className="mt-0.5 size-3 shrink-0 text-muted/50" />
                    )}
                    <span
                        className={cn(
                            "min-w-0 wrap-anywhere",
                            item.status === "completed"
                                ? "text-muted/85 line-through"
                                : item.status === "inProgress"
                                  ? "text-text"
                                  : "text-muted"
                        )}
                    >
                        {item.text}
                    </span>
                </li>
            ))}
        </ul>
    );
}
