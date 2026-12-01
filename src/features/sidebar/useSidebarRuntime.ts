import { useEffect, useLayoutEffect, useRef } from "react";
import { activity, useChatsStore } from "@/features/chats";
import { useShownChats } from "@/features/tabs/panes";
import { useSidebarStore } from "./store";

/**
 * Marks a chat seen as the user leaves it, so replies that come after show
 * it unread; forgets chats that are gone.
 */
export function useSidebarRuntime() {
    const shown = useShownChats();
    const before = useRef(shown);
    // Before paint, so one just left never shows unread for a frame.
    useLayoutEffect(() => {
        const list = useChatsStore.getState().chats;
        for (const id of before.current) {
            if (shown.has(id)) continue;
            const left = list.find((c) => c.id === id);
            if (left) useSidebarStore.getState().markSeen(left.id, activity(left));
        }
        before.current = shown;
    }, [shown]);

    useEffect(
        () =>
            useChatsStore.subscribe((s, before) => {
                if (s.loaded && s.chats !== before.chats) {
                    useSidebarStore.getState().prune(new Set(s.chats.map((c) => c.id)));
                }
            }),
        []
    );
}
