import { Collapsible } from "@base-ui/react/collapsible";
import { CaretDownIcon, XIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { create } from "zustand";
import { shelfRowClassName, shelfSectionClassName } from "@/features/composer";
import { cn } from "@/lib/cn";
import { IconButton, Ring } from "@/ui";
import type { Todos } from "./todos";
import { panelTransition } from "./transcript/line";
import { TodoList } from "./transcript/TodoList";

/** Lists closed with ✕, by the update they were closed at: the next brings it back. */
const useDismissed = create<Record<string, true>>()(() => ({}));

/**
 * The agent's todo list, on the composer's shelf: how far it is and the item
 * being worked on, the whole list on demand. Between turns an unfinished one
 * can be closed.
 */
export function TodoShelf({ todos, working }: { todos: Todos; working: boolean }) {
    const [open, setOpen] = useState(false);
    const dismissed = useDismissed((s) => todos.id in s);
    if (dismissed) return null;

    const { items } = todos;
    const done = items.filter((item) => item.status === "completed").length;
    const current =
        items.find((item) => item.status === "inProgress") ?? items.find((item) => item.status === "pending");

    return (
        <Collapsible.Root open={open} onOpenChange={setOpen} className={shelfSectionClassName}>
            <div className={shelfRowClassName}>
                <Collapsible.Trigger className="group/todos flex h-full min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:bg-hover">
                    <Ring fraction={done / items.length} className={done === items.length ? "text-success" : "text-muted"} />
                    <span
                        className={cn(
                            "min-w-0 flex-1 truncate transition-colors group-hover/todos:text-text",
                            working && !open ? "text-text" : "text-muted"
                        )}
                    >
                        {open ? "Todos" : (current?.text ?? "All done")}
                    </span>
                    <span className="flex shrink-0 items-center gap-1 px-2 text-xs text-muted tabular-nums transition-colors group-hover/todos:text-text">
                        {done}/{items.length}
                        <CaretDownIcon className={cn("size-2.5 transition-transform duration-200", open && "rotate-180")} />
                    </span>
                </Collapsible.Trigger>
                {!working && (
                    <IconButton
                        label="Dismiss"
                        side="top"
                        onClick={() => useDismissed.setState({ [todos.id]: true })}
                    >
                        <XIcon className="size-3.5" />
                    </IconButton>
                )}
            </div>
            <Collapsible.Panel className={panelTransition}>
                <TodoList
                    items={items}
                    live={working}
                    className="max-h-52 gap-1.5 overflow-y-auto overscroll-contain pt-0.5 pr-2.5 pb-1.5 pl-3 text-xs"
                />
            </Collapsible.Panel>
        </Collapsible.Root>
    );
}
