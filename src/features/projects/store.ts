import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useChatsStore } from "@/features/chats/store";
import { useComposerStore } from "@/features/composer/store";
import { baseName } from "@/lib/paths";

/** A folder the user works in. Chats run in one; a project can have none yet. */
type Project = {
    path: string;
    /** Epoch millis of when it was first picked; decides its place in lists. */
    addedAt: number;
};

type ProjectsState = {
    /** Every project picked on this device, in the order they were added. */
    projects: Project[];
    /**
     * Deleted projects, by path, with when they were deleted. A folder with
     * chats would otherwise come back through them; adding it again, or a
     * chat started in it since, brings it back (`useHiddenFolders`).
     */
    removed: Record<string, number>;
    /** The names the user gave, by path; the rest go by their folder's name. */
    names: Record<string, string>;
    /** Paths in the order the user put them; the rest follow, oldest first. */
    order: string[];
    /** Adds `path` at the end; a project already listed stays where it is. */
    add: (path: string) => void;
    /** Takes `path` off the list. Its chats stay. */
    remove: (path: string) => void;
    /** Names the project; blank, or its folder's own name, goes back to that. */
    rename: (path: string, name: string) => void;
    /** Lists the projects in this order. */
    reorder: (paths: string[]) => void;
};

/**
 * The projects picked on this device, persisted to localStorage so a folder
 * chosen in the new-chat view stays listed before any chat runs in it.
 * Folders that only have chats are listed too (`useProjects`).
 */
const useProjectsStore = create<ProjectsState>()(
    persist(
        (set) => ({
            projects: [],
            removed: {},
            names: {},
            order: [],
            add: (path) =>
                set((s) => {
                    const { [path]: _, ...removed } = s.removed;
                    return {
                        projects: s.projects.some((p) => p.path === path)
                            ? s.projects
                            : [...s.projects, { path, addedAt: Date.now() }],
                        removed
                    };
                }),
            remove: (path) =>
                set((s) => ({
                    projects: s.projects.filter((p) => p.path !== path),
                    removed: { ...s.removed, [path]: Date.now() }
                })),
            rename: (path, name) =>
                set((s) => {
                    const { [path]: _, ...names } = s.names;
                    const next = name.trim();
                    return { names: next && next !== baseName(path) ? { ...names, [path]: next } : names };
                }),
            reorder: (order) => set({ order })
        }),
        {
            name: "vespcode.projects",
            storage: createJSONStorage(() => localStorage),
            partialize: (s) => ({ projects: s.projects, removed: s.removed, names: s.names, order: s.order })
        }
    )
);

/**
 * Deleted projects' folders that stay out of lists: every one without a chat
 * started in it since it was deleted.
 */
export function useHiddenFolders(): Set<string> {
    const removed = useProjectsStore((s) => s.removed);
    const chats = useChatsStore((s) => s.chats);
    return useMemo(() => {
        const hidden = new Set(Object.keys(removed));
        for (const chat of chats) {
            const at = removed[chat.cwd];
            if (at != null && chat.createdAt > at) hidden.delete(chat.cwd);
        }
        return hidden;
    }, [removed, chats]);
}

/**
 * Every project path: the saved ones and every chat's folder, once each,
 * deleted ones left out. The ones the user put in order come first, in that
 * order; the rest follow by when each was first seen (picked, or its first
 * chat created), so projects never move on their own and new ones land at
 * the bottom.
 */
export function useProjects(): string[] {
    const saved = useProjectsStore((s) => s.projects);
    const order = useProjectsStore((s) => s.order);
    const hidden = useHiddenFolders();
    const chats = useChatsStore((s) => s.chats);
    return useMemo(() => {
        const first = new Map<string, number>();
        const see = (path: string, at: number) =>
            first.set(path, Math.min(first.get(path) ?? Infinity, at));
        for (const project of saved) see(project.path, project.addedAt);
        for (const chat of chats) {
            if (!hidden.has(chat.cwd)) see(chat.cwd, chat.createdAt);
        }
        const placed = new Map(order.map((path, index) => [path, index]));
        return [...first]
            .sort((a, b) => {
                const [at, bt] = [placed.get(a[0]), placed.get(b[0])];
                if (at != null && bt != null) return at - bt;
                if (at != null || bt != null) return at != null ? -1 : 1;
                return a[1] - b[1];
            })
            .map(([path]) => path);
    }, [saved, order, hidden, chats]);
}

const nameOf = (names: Record<string, string>, path: string) => names[path] ?? baseName(path);

/** What the project at `path` is called: the name the user gave it, else its folder's. */
export function useProjectName(path: string): string {
    return useProjectsStore((s) => nameOf(s.names, path));
}

/** `useProjectName` for any path, where a list names several. */
export function useProjectNames(): (path: string) => string {
    const names = useProjectsStore((s) => s.names);
    return (path) => nameOf(names, path);
}

/** Same actions outside React. */
export const projects = {
    add: (path: string) => useProjectsStore.getState().add(path),
    /** Takes the project off the lists, out of the new-chat view if it was picked there, and its new-chat drafts with it. */
    remove: (path: string) => {
        useProjectsStore.getState().remove(path);
        const chats = useChatsStore.getState();
        if (chats.newChatCwd === path) chats.setNewChatCwd(null);
        useComposerStore.getState().discardFolderDrafts(path);
    },
    name: (path: string) => nameOf(useProjectsStore.getState().names, path),
    rename: (path: string, name: string) => useProjectsStore.getState().rename(path, name),
    reorder: (paths: string[]) => useProjectsStore.getState().reorder(paths)
};
