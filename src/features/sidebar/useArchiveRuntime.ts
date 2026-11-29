import { useEffect } from "react";
import type { Chat, Session } from "@/proto";
import { activity, chats, chatTitle, useChatsStore } from "@/features/chats";
import { useSettingsStore } from "@/features/settings";
import { useTabsStore } from "@/features/tabs/store";
import { useShortcut } from "@/keybindings";
import { toast } from "@/ui";
import { warn } from "./rows";

const DAY_MS = 24 * 60 * 60_000;
const SWEEP_EVERY_MS = 10 * 60_000;

/**
 * Chats seen archived, by id, with the activity they had then. One that's
 * unarchived at that same activity was brought back by hand, so it isn't
 * archived again until a newer turn has gone idle.
 */
const RECORD_KEY = "vespcode.archivedAt";

let record: Record<string, number> | null = null;

function getRecord(): Record<string, number> {
    if (record) return record;
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(RECORD_KEY) ?? "{}");
        record = parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
    } catch {
        record = {};
    }
    return record;
}

function setRecord(next: Record<string, number>) {
    record = next;
    localStorage.setItem(RECORD_KEY, JSON.stringify(next));
}

/** Notes each archived chat not yet in the record; chats gone drop out. */
function noteArchived(list: Chat[]) {
    const current = getRecord();
    let changed = false;
    const next: Record<string, number> = {};
    for (const chat of list) {
        const at = activity(chat);
        if (chat.archived && current[chat.id] !== at) changed = true;
        if (chat.archived || current[chat.id] === at) next[chat.id] = at;
    }
    if (changed || Object.keys(next).length !== Object.keys(current).length) setRecord(next);
}

/** Running, waiting on the user, or with prompts or background tasks still to go. */
const busy = (session: Session | undefined) =>
    !!session &&
    (session.working ||
        session.asking ||
        session.secrets.length > 0 ||
        session.queued.length > 0 ||
        session.tasks.length > 0);

/** Archives each chat idle `days` or more that isn't pinned, busy, shown, open in a tab or brought back by hand. */
function sweep(days: number) {
    const { loaded, chats: list, sessions, activeChatId } = useChatsStore.getState();
    if (!loaded) return;
    noteArchived(list);
    const open = new Set(useTabsStore.getState().tabs.map((t) => t.chatId));
    const cutoff = Date.now() - days * DAY_MS;
    const seen = getRecord();
    for (const chat of list) {
        const at = activity(chat);
        if (chat.archived || seen[chat.id] === at || chat.pinnedAt != null || at > cutoff) continue;
        if (chat.id === activeChatId || open.has(chat.id) || busy(sessions[chat.id])) continue;
        chats.setArchived(chat.id, true).catch(warn);
    }
}

/** Archives the chat, or brings it back, with a toast to undo it; a pin comes back on undo. */
function toggleArchived(chat: Chat) {
    const archiving = !chat.archived;
    const pinned = chat.pinnedAt != null;
    chats
        .setArchived(chat.id, archiving)
        .then(() =>
            toast({
                title: `${archiving ? "Archived" : "Unarchived"} “${chatTitle(chat)}”`,
                actionProps: {
                    children: "Undo",
                    onClick: () => {
                        chats
                            .setArchived(chat.id, !archiving)
                            .then(() => (archiving && pinned ? chats.setPinned(chat.id, true) : undefined))
                            .catch(warn);
                    }
                }
            })
        )
        .catch((error: unknown) => {
            warn(error);
            toast.error({ title: `Couldn't ${archiving ? "archive" : "unarchive"} the chat`, description: String(error) });
        });
}

/**
 * Archiving: the "Archive chat" shortcut for the shown chat, and Settings ›
 * Chats › "Archive idle chats" (`chat.autoArchiveDays`), checked every few
 * minutes while the app is open. Mounted in `App`.
 */
export function useArchiveRuntime() {
    const days = useSettingsStore((s) => s.settings.chat.autoArchiveDays);
    const loaded = useChatsStore((s) => s.loaded);

    useShortcut("archiveChat", () => {
        const { chats: list, activeChatId } = useChatsStore.getState();
        const chat = list.find((c) => c.id === activeChatId);
        if (!chat) return false;
        toggleArchived(chat);
    });

    // Every archive, by hand or not, so unarchiving one keeps it out.
    useEffect(() => {
        if (!loaded) return;
        noteArchived(useChatsStore.getState().chats);
        return useChatsStore.subscribe((s, prev) => {
            if (s.chats !== prev.chats) noteArchived(s.chats);
        });
    }, [loaded]);

    useEffect(() => {
        if (!days || !loaded) return;
        sweep(days);
        const timer = window.setInterval(() => sweep(days), SWEEP_EVERY_MS);
        return () => window.clearInterval(timer);
    }, [days, loaded]);
}
