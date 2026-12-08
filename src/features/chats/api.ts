import { Channel } from "@tauri-apps/api/core";
import type {
    Attachment,
    Chat,
    ChatConfig,
    ChatsUpdate,
    HandoffMode,
    HarnessId,
    InputResponse,
    MessagesUpdate,
    NewWorktree,
    QueuedPrompt,
    SlashCommand,
    WorktreeStep
} from "@/proto";
import { backend } from "@/lib/backend";
import { isTauri } from "@/lib/platform";
import { withDev } from "./devStandIn";

/** Stops a watcher. */
export type Unwatch = () => void;

/**
 * Watches over a Tauri channel: `command` registers it (the first update, a
 * snapshot, is already on its way when it resolves) and `chat_unwatch` ends it.
 */
async function watch<T>(
    command: string,
    args: Record<string, unknown>,
    onUpdate: (update: T) => void,
    devWatch: (onUpdate: (update: T) => void) => Promise<Unwatch>
): Promise<Unwatch> {
    // Its own sink even when `onUpdate` is one already watching.
    if (!isTauri) return devWatch((update) => onUpdate(update));
    let live = true;
    const channel = new Channel<T>((update) => {
        if (live) onUpdate(update);
    });
    const id = await backend<number>(command, { ...args, onUpdate: channel });
    return () => {
        live = false;
        void backend("chat_unwatch", { id }).catch(() => {});
    };
}

/**
 * Starts a watch from an effect: the returned function stops it, even when
 * it runs before the watch is registered. A failure is logged under `label`.
 */
export function startWatch(watching: Promise<Unwatch>, label: string): Unwatch {
    let stopped = false;
    let unwatch: Unwatch | undefined;
    void watching
        .then((stop) => {
            if (stopped) stop();
            else unwatch = stop;
        })
        .catch((error: unknown) => console.warn(label, error));
    return () => {
        stopped = true;
        unwatch?.();
    };
}

/**
 * The one way the UI talks to chats; components never call `backend()` for
 * them. Under `bun run dev` an in-memory stand-in (`dev.ts`) answers, its
 * turns scripted.
 */
export const chatsApi = {
    /**
     * With `worktree`, the chat works in a worktree of its own (a new branch
     * in a folder of its own); `onProgress` hears each step of making it.
     * The dev stand-in makes one up.
     */
    create: (cwd: string, config: ChatConfig, worktree?: NewWorktree, onProgress?: (step: WorktreeStep) => void) => {
        if (!isTauri) {
            return withDev((dev) =>
                worktree ? dev.createInWorktree(cwd, config, worktree, onProgress) : dev.create(cwd, config)
            );
        }
        const channel = new Channel<WorktreeStep>((step) => onProgress?.(step));
        return backend<Chat>("chat_create", { cwd, config, worktree: worktree ?? null, onProgress: channel });
    },

    /** What the chat runs on; its live run picks it up from the next prompt. */
    setConfig: (chatId: string, config: ChatConfig) =>
        backend<Chat>("chat_set_config", { chatId, config }, () => withDev((dev) => dev.update(chatId, { config }))),

    /**
     * Hands the chat to the agent `config` runs on, in the chat itself or a
     * new one; resolves to the chat that continues. Its next prompt carries
     * a summary of what came before (prompts sent meanwhile wait for it).
     */
    handoff: (chatId: string, config: ChatConfig, mode: HandoffMode) =>
        backend<Chat>("chat_handoff", { chatId, config, mode }, () => withDev((dev) => dev.handoff(chatId, config, mode))),

    /**
     * Forks the chat at `messageId`: a new chat on the same agent, folder
     * and worktree, with the transcript up to that message copied in. Its
     * first prompt carries a summary of it, as a handoff's does.
     */
    fork: (chatId: string, messageId: string) =>
        backend<Chat>("chat_fork", { chatId, messageId }, () => withDev((dev) => dev.fork(chatId, messageId))),

    /** The reply streams to the chat's message watchers; while a turn runs it's queued. */
    send: (chatId: string, prompt: string, attachments: Attachment[] = []) =>
        backend<void>("chat_send", { chatId, prompt, attachments }, () =>
            withDev((dev) => dev.send(chatId, prompt, attachments))
        ),

    /** Starts the chat's agent ahead of its next prompt; unused, it closes after two minutes. */
    warm: (chatId: string) => backend<void>("chat_warm", { chatId }, () => undefined),

    /** `warm` for the new-chat view: an agent in `cwd` on `config`, for the chat its prompt makes. */
    warmNew: (cwd: string, config: ChatConfig) =>
        backend<void>("chat_warm_new", { cwd, config }, () => undefined),

    /**
     * Stops the running turn; its reply ends as stopped, and the queue
     * waits. With `takeBack`, a turn the agent hasn't answered yet leaves the
     * chat instead, resolving to its prompt once it's over.
     */
    interrupt: (chatId: string, takeBack: boolean) =>
        backend<QueuedPrompt | null>("chat_interrupt", { chatId, takeBack }, () => withDev((dev) => dev.interrupt(chatId, takeBack))),

    /** Answers the question or approval the turn waits on. */
    answer: (chatId: string, requestId: string, response: InputResponse) =>
        backend<void>("chat_answer", { chatId, requestId, response }, () =>
            withDev((dev) => dev.answer(chatId, requestId, response))
        ),

    /** The user's answer to a secret request; null declines. Goes to a private file, never the chat. */
    answerSecret: (id: string, value: string | null) =>
        backend<void>("secret_answer", { id, value }, () => withDev((dev) => dev.answerSecret(id, value))),

    stopTask: (chatId: string, taskId: string) =>
        backend<void>("chat_stop_task", { chatId, taskId }, () => withDev((dev) => dev.stopTask(chatId, taskId))),

    /** False if the prompt was sent already. */
    cancelQueued: (chatId: string, id: string) =>
        backend<boolean>("chat_queue_cancel", { chatId, id }, () => withDev((dev) => dev.cancelQueued(chatId, id))),

    /** Stops the running turn and sends the queued prompt next. */
    sendQueuedNow: (chatId: string, id: string) =>
        backend<void>("chat_queue_send_now", { chatId, id }, () => withDev((dev) => dev.sendQueuedNow(chatId, id))),

    reorderQueued: (chatId: string, ids: string[]) =>
        backend<void>("chat_queue_reorder", { chatId, ids }, () => withDev((dev) => dev.reorderQueued(chatId, ids))),

    /** `harness`'s commands and skills in `cwd`, before a chat's run lists its own. */
    commands: (harness: HarnessId, cwd: string) =>
        backend<SlashCommand[]>("harness_commands", { harness, cwd }, () => withDev((dev) => dev.commands())),

    /** Keeps a copy of a file to send; `data` is its base64. */
    saveAttachment: (name: string, data: string) =>
        backend<Attachment>("attachment_save", { name, data }, () => withDev((dev) => dev.saveAttachment(name, data))),

    /** Keeps a copy of a file on disk to send. */
    addAttachment: (path: string) => backend<Attachment>("attachment_add", { path }),

    /** An attachment as a `data:` URL, for previews. */
    attachmentUrl: (path: string, mimeType: string) =>
        backend<string>(
            "attachment_data_url",
            { path, mimeType },
            () => withDev((dev) => dev.attachmentUrl(path))
        ),

    /** A blank title clears it. */
    rename: (chatId: string, title: string | null) =>
        backend<Chat>("chat_rename", { chatId, title }, () =>
            withDev((dev) => dev.update(chatId, { title: title?.trim() || undefined }))
        ),

    setPinned: (chatId: string, pinned: boolean) =>
        backend<Chat>("chat_set_pinned", { chatId, pinned }, () =>
            withDev((dev) => dev.update(chatId, { pinnedAt: pinned ? Date.now() : undefined }))
        ),

    /** Archiving unpins. */
    setArchived: (chatId: string, archived: boolean) =>
        backend<Chat>("chat_set_archived", { chatId, archived }, () =>
            withDev((dev) => dev.update(chatId, archived ? { archived, pinnedAt: undefined } : { archived }))
        ),

    /** Deletes the chat and its transcript, stopping its agent. */
    remove: (chatId: string) =>
        backend<void>("chat_delete", { chatId }, () => withDev((dev) => dev.remove(chatId))),

    /** Every chat, then each change. */
    watchChats: (onUpdate: (update: ChatsUpdate) => void) =>
        watch("chat_watch", {}, onUpdate, (sink) => withDev((dev) => dev.watchChats(sink))),

    /** A chat's messages, then each change. */
    watchMessages: (chatId: string, onUpdate: (update: MessagesUpdate) => void) =>
        watch("chat_watch_messages", { chatId }, onUpdate, (sink) =>
            withDev((dev) => dev.watchMessages(chatId, sink))
        ),

    /** A folder's favicon or app icon as a data URL; null when it has none. */
    folderIcon: (path: string) =>
        backend<string | null>("folder_icon", { path }, () => null)
};
