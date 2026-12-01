import { useMemo } from "react";
import { useChatsStore } from "@/features/chats";
import { useHiddenFolders, useProjects } from "@/features/projects";
import { useShownChats } from "@/features/tabs/panes";
import type { Chat } from "@/proto";
import { LIVE, type LiveStatus } from "./status";
import { isUnread, useSidebarStore } from "./store";

type ProjectGroup = { path: string; chats: Chat[] };

export type SidebarGroups = {
    /** Every project in `useProjects` order, then folders that only chats remember. */
    projects: ProjectGroup[];
    archived: Chat[];
};

export type Counts = Record<LiveStatus, number>;

export type Statuses = {
    /** Chats that aren't idle, by id. */
    of: Map<string, LiveStatus>;
    /** How many listed chats have each status; archived ones don't count. */
    counts: Counts;
};

/**
 * Every chat's status: asking while its turn waits on the user, working
 * while it runs, unread when it replied since the user last left it
 * (`isUnread`; never a chat on screen, which is being read), else idle.
 */
export function useStatuses(): Statuses {
    const chats = useChatsStore((s) => s.chats);
    // A string, so session updates that change no status don't recompute.
    const liveKey = useChatsStore((s) =>
        Object.values(s.sessions)
            .filter((x) => x.working || x.asking || x.secrets.length > 0)
            .map((x) => `${x.chatId} ${x.asking || x.secrets.length > 0 ? "asking" : "working"}`)
            .sort()
            .join("\n")
    );
    const shown = useShownChats();
    const seen = useSidebarStore((s) => s.seen);
    const since = useSidebarStore((s) => s.since);
    const hidden = useHiddenFolders();

    return useMemo(() => {
        const live = new Map(
            liveKey
                .split("\n")
                .filter(Boolean)
                .map((line) => line.split(" ") as [string, LiveStatus])
        );
        const of = new Map<string, LiveStatus>();
        const counts: Counts = { asking: 0, working: 0, unread: 0 };
        for (const chat of chats) {
            const status =
                live.get(chat.id) ?? (!shown.has(chat.id) && isUnread(chat, seen, since) ? "unread" : null);
            if (!status) continue;
            of.set(chat.id, status);
            if (!chat.archived && !hidden.has(chat.cwd)) counts[status]++;
        }
        return { of, counts };
    }, [chats, liveKey, shown, seen, since, hidden]);
}

/** The filter in effect: the picked status, while some chat still has it. */
export function activeFilter(filter: LiveStatus | null, counts: Counts): LiveStatus | null {
    return filter && counts[filter] > 0 ? filter : null;
}

/**
 * The sidebar's groups. A chat has one place and keeps it whatever it's
 * doing: Archived if archived, else its folder's project (none while that
 * project is deleted). In a project, pinned chats come first, in pin order,
 * then the rest, most recently active first; the chats an agent started sit
 * right under the chat it all began with.
 */
export function useSidebarGroups(): SidebarGroups {
    const chats = useChatsStore((s) => s.chats);
    const known = useProjects();
    const hidden = useHiddenFolders();

    return useMemo(() => {
        const archived: Chat[] = [];
        const byPath = new Map<string, Chat[]>(known.map((path) => [path, []]));
        // Folders only chats remember (not a deleted project's), at the bottom.
        const orphans: string[] = [];

        for (const chat of chats) {
            if (chat.archived) archived.push(chat);
            else if (!hidden.has(chat.cwd)) {
                let list = byPath.get(chat.cwd);
                if (!list) {
                    list = [];
                    byPath.set(chat.cwd, list);
                    orphans.push(chat.cwd);
                }
                list.push(chat);
            }
        }
        // Fixed by their first chat, so they don't move.
        const firstAt = (path: string) =>
            Math.min(...(byPath.get(path) ?? []).map((c) => c.createdAt));
        orphans.sort((a, b) => firstAt(a) - firstAt(b));

        const projects = [...known, ...orphans].map((path) => ({
            path,
            chats: nest(pinnedFirst(byPath.get(path) ?? []))
        }));
        return { projects, archived: nest(archived) };
    }, [chats, known, hidden]);
}

/** Pinned chats in pin order (first pinned first), then the rest as they were. */
function pinnedFirst(list: Chat[]): Chat[] {
    const pinned = list.filter((c) => c.pinnedAt != null).sort((a, b) => a.pinnedAt! - b.pinnedAt!);
    return pinned.length ? [...pinned, ...list.filter((c) => c.pinnedAt == null)] : list;
}

/**
 * The chat each of `list`'s agent-started chats (`parentChatId`) sits under,
 * by id: the one its line of parents began with, as far up as `list` has them.
 */
export function rootsOf(list: Chat[]): Map<string, string> {
    const byId = new Map(list.map((c) => [c.id, c]));
    const roots = new Map<string, string>();
    for (const chat of list) {
        let root = chat;
        // Parents can't loop; the count only keeps bad data from hanging the page.
        for (let steps = 0; steps < list.length; steps++) {
            const parent = root.parentChatId != null ? byId.get(root.parentChatId) : undefined;
            if (!parent) break;
            root = parent;
        }
        if (root !== chat) roots.set(chat.id, root.id);
    }
    return roots;
}

/** `list` with the chats under another (`rootsOf`) right after it; the rest keep their order. */
function nest(list: Chat[]): Chat[] {
    const roots = rootsOf(list);
    if (!roots.size) return list;
    const under = new Map<string, Chat[]>();
    for (const chat of list) {
        const root = roots.get(chat.id);
        if (root) under.set(root, [...(under.get(root) ?? []), chat]);
    }
    return list.flatMap((chat) => (roots.has(chat.id) ? [] : [chat, ...(under.get(chat.id) ?? [])]));
}

/** How many of `chats` have each status. */
export function countStatuses(chats: Chat[], statuses: Statuses["of"]): Counts {
    const counts: Counts = { asking: 0, working: 0, unread: 0 };
    for (const chat of chats) {
        const status = statuses.get(chat.id);
        if (status) counts[status]++;
    }
    return counts;
}

/** The statuses some chat has, most urgent first. */
export const present = (counts: Counts) => LIVE.filter((status) => counts[status] > 0);
