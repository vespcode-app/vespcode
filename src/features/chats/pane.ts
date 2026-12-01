import { createContext, use } from "react";
import type { Chat } from "@/proto";
import { useChatsStore } from "./store";

/** One of the main column's panes: the tab it shows, and where that tab is. */
export type ChatPane = {
    tabId: string;
    /** Null for the new-chat view. */
    chatId: string | null;
    /** The subagent thread shown, as the chats store's `subagent`. */
    subagent: string[];
    /** Its tab is the shown one: shortcuts and the panels act on its chat. */
    focused: boolean;
    /** There are others beside it. */
    split: boolean;
};

/** The pane what's rendered is in. */
export const ChatPaneContext = createContext<ChatPane | null>(null);

export function useChatPane(): ChatPane {
    const pane = use(ChatPaneContext);
    if (!pane) throw new Error("not in a chat pane");
    return pane;
}

/** The pane's chat, if it shows one. */
export function usePaneChat(): Chat | undefined {
    const { chatId } = useChatPane();
    return useChatsStore((s) => (chatId ? s.chats.find((c) => c.id === chatId) : undefined));
}
