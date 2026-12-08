import { create } from "zustand";
import { persist } from "zustand/middleware";
import { debouncedStorage } from "@/lib/debouncedStorage";
import type { Attachment, ChatConfig } from "@/proto";

/** New-chat drafts are keyed `new:<uuid>`; chat ids are UUIDs, so they can't collide. */
const NEW_PREFIX = "new:";
const mintNewKey = () => `${NEW_PREFIX}${crypto.randomUUID()}`;
export const isNewDraftKey = (key: string) => key.startsWith(NEW_PREFIX);
/** The one new-chat draft's key, from before there could be several. */
const OLD_NEW = "new";

/**
 * Where a new chat works: the folder's own checkout, or a worktree made for
 * it as its first prompt is sent (a new branch in a folder of its own).
 */
export type Workspace = "local" | "worktree";

/** A new-chat draft that isn't the one open in the new-chat view. */
export type ParkedDraft = {
    /** Where its chat would run, and on what, as they were when it was left. */
    cwd: string | null;
    config: ChatConfig | null;
    workspace: Workspace;
    /** When it was left. */
    at: number;
};

type ComposerState = {
    /**
     * Unsent text by chat id, or a new-chat draft's `new:` key, so a
     * half-written prompt survives switching chats and restarts. Empty
     * drafts are dropped.
     */
    drafts: Record<string, string>;
    /** Files attached to the unsent prompt, by the same keys as `drafts`. */
    attachments: Record<string, Attachment[]>;
    /** The new-chat draft the new-chat view edits. */
    newDraftId: string;
    /** The other new-chat drafts, by key; their text and files are in `drafts` and `attachments`. */
    parked: Record<string, ParkedDraft>;
    /** What the next new chat runs on, once picked; else Settings' defaults. */
    newChatConfig: ChatConfig | null;
    /** Where the next new chat works. Remembered. */
    newChatWorkspace: Workspace;
    /** The branch a new chat's worktree starts from; null for the checked-out one. Not remembered. */
    newChatBase: string | null;
    /** Bumped to ask the composer for the caret back. */
    focusToken: number;
    setDraft: (chatId: string | null, text: string) => void;
    setAttachments: (chatId: string | null, attachments: Attachment[]) => void;
    setNewChatConfig: (config: ChatConfig | null) => void;
    setNewChatWorkspace: (workspace: Workspace) => void;
    setNewChatBase: (base: string | null) => void;
    focus: () => void;
    /**
     * Gives the new-chat view a blank draft, parking the open one (in `cwd`,
     * where its chat would have run) if it has anything in it.
     */
    parkNewDraft: (cwd: string | null) => void;
    /**
     * Makes a parked new-chat draft the one the new-chat view edits, on what
     * it was left on; the open one (in `cwd`) is parked in its place.
     */
    openDraft: (key: string, cwd: string | null) => void;
    /** Throws a draft away: its text, files and, for a parked one, its settings. */
    discardDraft: (key: string) => void;
    /** Discards the parked new-chat drafts in `cwd` (its project was deleted). */
    discardFolderDrafts: (cwd: string) => void;
    /** Drops the drafts of chats that are gone. */
    pruneDrafts: (chatIds: Set<string>) => void;
};

/**
 * Drafts live here rather than in the composer so they outlive it. Kept per
 * device (localStorage), as is the new chat's config: both conveniences.
 */
export const useComposerStore = create<ComposerState>()(
    persist(
        (set) => ({
            drafts: {},
            attachments: {},
            newDraftId: mintNewKey(),
            parked: {},
            newChatConfig: null,
            newChatWorkspace: "local",
            newChatBase: null,
            focusToken: 0,
            setDraft: (chatId, text) =>
                set((s) => {
                    const key = chatId ?? s.newDraftId;
                    const rest = omit(s.drafts, key);
                    return { drafts: text ? { ...rest, [key]: text } : rest };
                }),
            setAttachments: (chatId, attachments) =>
                set((s) => {
                    const key = chatId ?? s.newDraftId;
                    const rest = omit(s.attachments, key);
                    return { attachments: attachments.length ? { ...rest, [key]: attachments } : rest };
                }),
            setNewChatConfig: (newChatConfig) => set({ newChatConfig }),
            setNewChatWorkspace: (newChatWorkspace) => set({ newChatWorkspace }),
            setNewChatBase: (newChatBase) => set({ newChatBase }),
            focus: () => set((s) => ({ focusToken: s.focusToken + 1 })),
            parkNewDraft: (cwd) =>
                set((s) => {
                    if (isEmpty(s, s.newDraftId)) return s;
                    return { parked: park(s, cwd), newDraftId: mintNewKey(), newChatBase: null };
                }),
            openDraft: (key, cwd) =>
                set((s) => {
                    const draft = s.parked[key];
                    if (!draft) return s;
                    return {
                        parked: omit(park(s, cwd), key),
                        newDraftId: key,
                        newChatConfig: draft.config,
                        newChatWorkspace: draft.workspace,
                        newChatBase: null
                    };
                }),
            discardDraft: (key) => set((s) => dropDrafts(s, (k) => k === key)),
            discardFolderDrafts: (cwd) => set((s) => dropDrafts(s, (key) => s.parked[key]?.cwd === cwd)),
            pruneDrafts: (chatIds) =>
                set((s) => dropDrafts(s, (key) => !isNewDraftKey(key) && !chatIds.has(key)))
        }),
        {
            name: "vespcode.composer",
            // Not written on every keystroke: once typing pauses.
            storage: debouncedStorage(),
            // The worktree's base is for the chat at hand.
            partialize: (s) => ({
                drafts: s.drafts,
                attachments: s.attachments,
                newDraftId: s.newDraftId,
                parked: s.parked,
                newChatConfig: s.newChatConfig,
                newChatWorkspace: s.newChatWorkspace
            }),
            merge: (saved, current) => {
                const state = { ...current, ...(saved as Partial<ComposerState> | undefined) };
                // The one new-chat draft there used to be becomes the open one.
                const moved = <T,>(record: Record<string, T>) =>
                    OLD_NEW in record
                        ? { ...omit(record, OLD_NEW), [state.newDraftId]: record[OLD_NEW]! }
                        : record;
                return { ...state, drafts: moved(state.drafts), attachments: moved(state.attachments) };
            }
        }
    )
);

/** A draft's key: the chat's id, or the open new-chat draft's for null. */
const keyOf = (chatId: string | null) => chatId ?? useComposerStore.getState().newDraftId;

const isEmpty = (s: Pick<ComposerState, "drafts" | "attachments">, key: string) =>
    !s.drafts[key]?.trim() && !s.attachments[key]?.length;

/** `record` without `key`. */
function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
    const { [key]: _, ...rest } = record;
    return rest;
}

/** The parked drafts with the open one (in `cwd`) among them, if it has anything in it. */
function park(s: ComposerState, cwd: string | null): Record<string, ParkedDraft> {
    if (isEmpty(s, s.newDraftId)) return s.parked;
    const left = { cwd, config: s.newChatConfig, workspace: s.newChatWorkspace, at: Date.now() };
    return { ...s.parked, [s.newDraftId]: left };
}

/** Drops the drafts whose keys `gone` picks: their text, files and parked settings. */
function dropDrafts(s: ComposerState, gone: (key: string) => boolean): ComposerState | Partial<ComposerState> {
    const keys = new Set([s.drafts, s.attachments, s.parked].flatMap(Object.keys).filter(gone));
    // Unchanged: the same state, so nothing re-renders or saves.
    if (keys.size === 0) return s;
    const keep = <T,>(record: Record<string, T>) =>
        Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)));
    return { drafts: keep(s.drafts), attachments: keep(s.attachments), parked: keep(s.parked) };
}

/** The chat's unsent text (the new-chat view's for null). */
export const useDraft = (chatId: string | null) =>
    useComposerStore((s) => s.drafts[chatId ?? s.newDraftId] ?? "");

/** Whether the chat has unsent text or files. */
export const useHasDraft = (chatId: string) => useComposerStore((s) => !isEmpty(s, chatId));

/** Same actions outside React. */
export const composer = {
    draft: (chatId: string | null) => useComposerStore.getState().drafts[keyOf(chatId)] ?? "",
    setDraft: (chatId: string | null, text: string) =>
        useComposerStore.getState().setDraft(chatId, text),
    /** Whether the chat has no unsent text or files. */
    isEmpty: (chatId: string | null) => isEmpty(useComposerStore.getState(), keyOf(chatId)),
    focus: () => useComposerStore.getState().focus(),
    discardDraft: (key: string) => useComposerStore.getState().discardDraft(key),
    /** Moves a chat's unsent text and files to another, as a handoff to a new chat does. */
    moveDraft: (from: string, to: string) => {
        const state = useComposerStore.getState();
        const text = state.drafts[from] ?? "";
        const files = state.attachments[from] ?? [];
        state.setDraft(to, text);
        state.setAttachments(to, files);
        state.setDraft(from, "");
        state.setAttachments(from, []);
    }
};

const NO_ATTACHMENTS: Attachment[] = [];

/** The files attached to the chat's unsent prompt. */
export const useDraftAttachments = (chatId: string | null) =>
    useComposerStore((s) => s.attachments[chatId ?? s.newDraftId] ?? NO_ATTACHMENTS);

/** Attaches more files to the chat's unsent prompt. */
export function addDraftAttachments(chatId: string | null, added: Attachment[]) {
    const state = useComposerStore.getState();
    state.setAttachments(chatId, [...(state.attachments[keyOf(chatId)] ?? []), ...added]);
}
