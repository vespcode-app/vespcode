import { create } from "zustand";
import type { Attachment, InputResponse, Message, MessagesUpdate, QueuedPrompt, TurnCheckpoint } from "@/proto";
import { chatsApi, type Unwatch } from "@/features/chats/api";
import { useChatsStore } from "@/features/chats/store";
import { addDraftAttachments, composer, useComposerStore } from "@/features/composer/store";
import { git } from "@/features/git/store";
import { settings } from "@/features/settings";
import { tabs } from "@/features/tabs/store";
import { errorMessage } from "@/lib/errors";
import { toast } from "@/ui";
import { newChatConfig } from "./config";
import { foldEvent, stampEvent } from "./fold";
import { setups, useSetups } from "./setup";

/** A chat's messages. */
type Transcript = {
    messages: Message[];
    /** Its turns' checkpoints, oldest first. */
    checkpoints: TurnCheckpoint[];
    /** Its snapshot came. */
    loaded: boolean;
};

/** The watched chats' transcripts, by chat id. */
const useChatStore = create<{ byChat: Record<string, Transcript> }>()(() => ({ byChat: {} }));

/** The new-chat view's: there's nothing to come. */
const BLANK: Transcript = { messages: [], checkpoints: [], loaded: true };
const UNREAD: Transcript = { messages: [], checkpoints: [], loaded: false };

/** The chat's messages, while it's watched (`watchChat`); none for null. */
export const useTranscript = (chatId: string | null) =>
    useChatStore((s) => (chatId ? (s.byChat[chatId] ?? UNREAD) : BLANK));

function applyTo(transcript: Transcript, update: MessagesUpdate): Transcript {
    const { messages } = transcript;
    switch (update.kind) {
        case "snapshot":
            // Its checkpoints follow, if there are any.
            return { messages: update.messages, checkpoints: [], loaded: true };
        case "upsert": {
            const { message } = update;
            const at = messages.findIndex((m) => m.id === message.id);
            return { ...transcript, messages: at < 0 ? [...messages, message] : messages.with(at, message) };
        }
        case "events": {
            const at = messages.findIndex((m) => m.id === update.messageId);
            if (at < 0) return transcript;
            const message = messages[at]!;
            const now = Date.now();
            let parts = message.parts;
            for (const event of update.events) parts = stampEvent(foldEvent(parts, event), event, now);
            return { ...transcript, messages: messages.with(at, { ...message, parts }) };
        }
        case "removed": {
            const gone = new Set(update.messageIds);
            return {
                ...transcript,
                messages: messages.filter((m) => !gone.has(m.id)),
                checkpoints: transcript.checkpoints.filter((c) => !gone.has(c.messageId))
            };
        }
        case "checkpoints":
            return { ...transcript, checkpoints: update.checkpoints };
    }
}

/**
 * Updates that came since the last frame, by chat: they go into the store
 * together, once a frame, so a streaming reply renders once a frame rather
 * than once a token.
 */
const queued = new Map<string, MessagesUpdate[]>();
let frame: number | undefined;
let fallback: ReturnType<typeof setTimeout> | undefined;

function enqueue(chatId: string, update: MessagesUpdate) {
    const updates = queued.get(chatId);
    if (updates) updates.push(update);
    else queued.set(chatId, [update]);
    if (frame !== undefined) return;
    frame = requestAnimationFrame(applyQueued);
    // A hidden window gets no frames; its updates mustn't pile up meanwhile.
    fallback = setTimeout(applyQueued, 250);
}

function applyQueued() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    clearTimeout(fallback);
    frame = fallback = undefined;
    if (queued.size === 0) return;
    const batch = [...queued];
    queued.clear();
    useChatStore.setState((s) => {
        const byChat = { ...s.byChat };
        for (const [chatId, updates] of batch) byChat[chatId] = updates.reduce(applyTo, byChat[chatId] ?? UNREAD);
        return { byChat };
    });
}

/** An open watch: how many want it, and a promise settled once it's registered. */
type Watch = { users: number; ready: Promise<void>; stop?: Unwatch };

const watches = new Map<string, Watch>();

/**
 * Watches the chat's messages until released. `ready` resolves once the
 * watch is registered, so nothing sent after is missed. A chat watched
 * already shares the watch it has.
 */
export function watchChat(chatId: string): { ready: Promise<void>; release: () => void } {
    let watch = watches.get(chatId);
    if (!watch) {
        const opened: Watch = { users: 0, ready: Promise.resolve() };
        watch = opened;
        watches.set(chatId, opened);
        useChatStore.setState((s) => ({ byChat: { ...s.byChat, [chatId]: UNREAD } }));
        opened.ready = chatsApi
            .watchMessages(chatId, (update) => {
                if (watches.get(chatId) === opened) enqueue(chatId, update);
            })
            .then((stop) => {
                // Let go of meanwhile: this one's no longer wanted.
                if (watches.get(chatId) === opened) opened.stop = stop;
                else stop();
            })
            .catch((error: unknown) => console.warn("[chat]", error));
    }
    const held = watch;
    held.users++;
    let released = false;
    const release = () => {
        if (released) return;
        released = true;
        if (--held.users > 0) return;
        watches.delete(chatId);
        queued.delete(chatId);
        held.stop?.();
        useChatStore.setState((s) => {
            const { [chatId]: _, ...byChat } = s.byChat;
            return { byChat };
        });
    };
    return { ready: held.ready, release };
}

const warn = (title: string) => (error: unknown) =>
    toast.error({ title, description: errorMessage(error) });

/** Whether a new chat in `cwd` gets a worktree: picked, and `cwd` is a checkout with a commit. */
export function wantsWorktree(cwd: string) {
    if (useComposerStore.getState().newChatWorkspace !== "worktree") return false;
    return !!git.known(cwd)?.commit;
}

/**
 * Makes the new-chat view's chat in `cwd`, in a worktree when one is
 * picked; its setup card follows along (`./setup.ts`).
 */
async function createChat(cwd: string, prompt: string, attachments: Attachment[]) {
    setups.dismiss();
    if (!wantsWorktree(cwd)) return chatsApi.create(cwd, newChatConfig());
    const base = useComposerStore.getState().newChatBase ?? undefined;
    setups.begin(prompt, attachments, settings.get().worktrees.branchNaming === "semantic");
    // A files-only prompt names the branch after its files.
    const hint = prompt || attachments.map((a) => a.name).join(" ");
    try {
        const chat = await chatsApi.create(cwd, newChatConfig(), { base, hint }, setups.step);
        setups.created(chat);
        useComposerStore.getState().setNewChatBase(null);
        return chat;
    } catch (error) {
        setups.failed(errorMessage(error));
        throw error;
    } finally {
        // The branch it took is in use now.
        void git.refresh(cwd, true);
    }
}

/**
 * Sends a prompt (and files) to the chat; from the new-chat view (null), first
 * makes a chat in the folder picked for it (in a worktree of its own, when
 * picked) and opens that. While the chat's turn runs the prompt waits in
 * its queue.
 */
export async function send(chatId: string | null, prompt: string, attachments: Attachment[] = []) {
    const text = prompt.trim();
    if (!text && attachments.length === 0) return;
    if (!chatId) {
        const cwd = useChatsStore.getState().newChatCwd;
        if (!cwd) {
            toast.error({ title: "Choose a folder first", description: "Pick where the agent should work." });
            return;
        }
        // One chat at a time.
        const draft = useSetups.getState().draft;
        if (draft && !draft.error) return;
        try {
            chatId = (await createChat(cwd, text, attachments)).id;
        } catch (error) {
            // The prompt goes back in the box, unless something new is there.
            if (composer.isEmpty(null)) {
                composer.setDraft(null, prompt);
                useComposerStore.getState().setAttachments(null, attachments);
            }
            // A worktree's setup card says why.
            if (useSetups.getState().draft?.error) return;
            return warn("Couldn't start a chat")(error);
        }
        tabs.started(chatId);
    }
    const watch = watchChat(chatId);
    try {
        await watch.ready;
        await chatsApi.send(chatId, text, attachments).catch(warn("Couldn't send"));
    } finally {
        watch.release();
    }
}

/** Puts a prompt sent (or queued) before back in the composer, ahead of what's typed there. */
function putBack(chatId: string, item: QueuedPrompt) {
    const text = [item.prompt, composer.draft(chatId)].filter((part) => part.trim()).join("\n\n");
    composer.setDraft(chatId, text);
    if (item.attachments?.length) addDraftAttachments(chatId, item.attachments);
    composer.focus();
}

/**
 * Stops the chat's running turn. If the agent hasn't answered yet, its prompt
 * goes back to the composer, unless something new is there.
 */
export async function stop(chatId: string) {
    const prompt = useChatStore.getState().byChat[chatId]?.messages.findLast((m) => m.role === "user");
    // The context meter's Compact sends that, as do idle chats; it wasn't typed.
    const compacting = prompt?.parts.some((p) => p.kind === "text" && p.text === "/compact");
    try {
        const taken = await chatsApi.interrupt(chatId, composer.isEmpty(chatId) && !compacting);
        if (!taken) return;
        setups.takenBack(chatId, taken.prompt);
        putBack(chatId, taken);
    } catch (error) {
        warn("Couldn't stop it")(error);
    }
}

/** Answers what the chat's turn waits on. */
export const answer = (chatId: string, requestId: string, response: InputResponse) =>
    void chatsApi.answer(chatId, requestId, response).catch(warn("Couldn't answer"));

/** A chat's queue and background tasks. */
export const queue = {
    cancel: (chatId: string, id: string) =>
        void chatsApi.cancelQueued(chatId, id).catch(warn("Couldn't remove it")),
    /** Takes a prompt off the queue and back to the composer, ahead of what's typed there. */
    edit: async (chatId: string, item: QueuedPrompt) => {
        try {
            // Too late: it was sent meanwhile.
            if (!(await chatsApi.cancelQueued(chatId, item.id))) return;
        } catch (error) {
            warn("Couldn't edit it")(error);
            return;
        }
        putBack(chatId, item);
    },
    sendNow: (chatId: string, id: string) => void chatsApi.sendQueuedNow(chatId, id).catch(warn("Couldn't send")),
    stopTask: (chatId: string, taskId: string) =>
        void chatsApi.stopTask(chatId, taskId).catch(warn("Couldn't stop it"))
};

// A worktree chat's setup ends once its agent answers.
useChatStore.subscribe((s, before) => {
    for (const [chatId, transcript] of Object.entries(s.byChat)) {
        if (transcript !== before.byChat[chatId]) setups.observe(chatId, transcript.messages);
    }
});
