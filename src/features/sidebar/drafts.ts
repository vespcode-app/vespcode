import { useChatsStore } from "@/features/chats";
import { isNewDraftKey, useComposerStore } from "@/features/composer/store";
import { useShownChats } from "@/features/tabs/panes";

/** A new-chat draft as the sidebar lists it. */
export type NewChatDraft = {
    key: string;
    /** Its unsent text, trimmed. */
    text: string;
    /** How many files are attached to it. */
    files: number;
    /** Where its chat would run; null while no folder is picked. */
    cwd: string | null;
    /** The one the new-chat view edits. */
    open: boolean;
};

/**
 * The new-chat drafts: the open one (blank too, while the new-chat view
 * shows it), then the ones left with something in them, newest first.
 */
export function useNewChatDrafts(): NewChatDraft[] {
    const drafts = useComposerStore((s) => s.drafts);
    const attachments = useComposerStore((s) => s.attachments);
    const openKey = useComposerStore((s) => s.newDraftId);
    const parked = useComposerStore((s) => s.parked);
    const openCwd = useChatsStore((s) => s.newChatCwd);
    const viewing = useShownChats().has(null);

    const keys = new Set([openKey, ...Object.keys(drafts), ...Object.keys(attachments)]);
    const list: (NewChatDraft & { at: number })[] = [];
    for (const key of keys) {
        if (!isNewDraftKey(key)) continue;
        const open = key === openKey;
        const text = drafts[key]?.trim() ?? "";
        const files = attachments[key]?.length ?? 0;
        if (!text && !files && !(open && viewing)) continue;
        const left = parked[key];
        list.push({
            key,
            text,
            files,
            cwd: open ? openCwd : (left?.cwd ?? null),
            open,
            at: open ? Infinity : (left?.at ?? 0)
        });
    }
    return list.sort((a, b) => b.at - a.at);
}
