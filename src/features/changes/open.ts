import { useChatsStore, workDir } from "@/features/chats/store";
import { panelTabs, usePanelTabsStore } from "@/features/panel-tabs/store";
import { tildifyHome } from "@/lib/home";

type ChatsState = ReturnType<typeof useChatsStore.getState>;

/** The open chat's folder (its worktree, if any), or the new-chat view's pick; null when there's neither. */
function folderOf({ chats, activeChatId, newChatCwd }: ChatsState): string | null {
    const chat = chats.find((c) => c.id === activeChatId);
    return (chat ? workDir(chat) : newChatCwd) || null;
}

/** The open chat's folder, or the new-chat view's pick; null when there's neither. */
export const currentFolder = () => folderOf(useChatsStore.getState());

/** `currentFolder()`, for render. */
export const useCurrentFolder = () => useChatsStore(folderOf);

/**
 * Shows `cwd`'s uncommitted changes in a diff tab, the one already showing
 * them if any, bringing the tabs panel up if it's away. The tab's id; null
 * when there's no folder to show.
 */
export function openChangesTab(cwd: string | null = currentFolder()): string | null {
    if (!cwd) return null;
    return panelTabs.reveal(
        (t) => t.kind === "diff" && t.diff?.cwd === cwd && !t.diff.chatId,
        () => ({ kind: "diff", title: "Changes", detail: tildifyHome(cwd), diff: { cwd } })
    );
}

/**
 * Shows what a turn of chat `chatId` changed in `cwd`'s checkout in a diff
 * tab of its own, the one already showing it if any: an earlier `turn`, or
 * whichever is the latest.
 */
export function openTurnChangesTab(chatId: string, cwd: string, turn?: { messageId: string; number: number }): string {
    const messageId = turn?.messageId;
    const diff = { cwd, chatId, messageId };
    const open = usePanelTabsStore
        .getState()
        .tabs.find((t) => t.kind === "diff" && t.diff?.chatId === chatId && t.diff.messageId === messageId);
    // A handed-off chat may have moved folders since.
    if (open && open.diff?.cwd !== cwd) panelTabs.update(open.id, { detail: tildifyHome(cwd), diff });
    return panelTabs.reveal(
        (t) => t.id === open?.id,
        () => ({ kind: "diff", title: turn ? `Turn ${turn.number}` : "Last turn", detail: tildifyHome(cwd), diff })
    );
}
