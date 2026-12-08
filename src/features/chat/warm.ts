import { useEffect } from "react";
import type { ChatConfig } from "@/proto";
import { chatsApi } from "@/features/chats/api";
import { useComposerStore } from "@/features/composer";
import { wantsWorktree } from "./store";

/**
 * How often typing renews a warm agent's lease. The backend lets one go
 * after two minutes without a prompt.
 */
const RENEW_MS = 30_000;

/** When each warm agent was last asked for, by `keyOf`. */
const asked = new Map<string, number>();

function keyOf(chatId: string | null, cwd: string, config: ChatConfig) {
    return chatId ?? `new:${cwd}:${JSON.stringify(config)}`;
}

/**
 * Starts the pane's agent while a prompt is typed for it, so its CLI has
 * booted by the time the prompt is sent (Claude's takes a second or two).
 * In the new-chat view it's one in `cwd` on `config`, which the chat the
 * prompt makes takes over; never for a chat that gets a worktree of its
 * own, as that's made on send. Harnesses that can't warm ignore it.
 */
export function useWarmAgent(chatId: string | null, cwd: string, config: ChatConfig, busy: boolean) {
    const draft = useComposerStore((s) => s.drafts[chatId ?? s.newDraftId] ?? "");
    useEffect(() => {
        // A turn running has its agent up already.
        if (!draft.trim() || busy || !cwd) return;
        if (!chatId && wantsWorktree(cwd)) return;
        const key = keyOf(chatId, cwd, config);
        const now = Date.now();
        if (now - (asked.get(key) ?? 0) < RENEW_MS) return;
        asked.set(key, now);
        const warming = chatId ? chatsApi.warm(chatId) : chatsApi.warmNew(cwd, config);
        warming.catch((error: unknown) => {
            asked.delete(key);
            console.warn("[warm]", error);
        });
    }, [draft, busy, chatId, cwd, config]);
}
