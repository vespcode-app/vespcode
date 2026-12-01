import type { Message, TodoItem } from "@/proto";

/** An agent's todo list: `id` is the update's. */
export type Todos = { id: string; items: TodoItem[] };

/**
 * The list to show for a chat: the one its last reply kept, or, while a new
 * reply that hasn't kept one runs, the one before's. Nothing once it's all
 * done, but in the reply that's finishing it.
 */
export function currentTodos(messages: Message[]): Todos | undefined {
    const at = messages.findLastIndex((m) => m.role === "assistant");
    const last = messages[at];
    if (!last) return undefined;
    const streaming = last.status === "streaming";
    const own = todosOf(last);
    const before = !own && streaming ? messages.slice(0, at).findLast((m) => m.role === "assistant") : undefined;
    const todos = own ?? (before && todosOf(before));
    if (!todos?.items.length) return undefined;
    const done = todos.items.every((item) => item.status === "completed");
    return done && !(own && streaming) ? undefined : todos;
}

/** The last list a reply's agent kept; its subagents' are their own. */
function todosOf(message: Message): Todos | undefined {
    for (const part of message.parts.toReversed()) {
        if (part.kind === "tool" && part.call.kind === "todo" && !part.isError) {
            return { id: `${message.id}/${part.id}`, items: part.call.items };
        }
    }
    return undefined;
}
