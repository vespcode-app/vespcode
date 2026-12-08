import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type {
    Attachment,
    BackgroundTask,
    ChatConfig,
    Handoff,
    HandoffMode,
    Message,
    SecretRequest,
    TurnCheckpoint,
    Worktree
} from "@/proto";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { useMinuteClock } from "@/lib/time";
import { useChatPane, usePaneChat } from "@/features/chats/pane";
import { useChatsStore, useSession, useWorking, workDir } from "@/features/chats/store";
import { RestoreDialog, type RestoreRequest } from "@/features/changes";
import {
    carriesFiles,
    Composer,
    ContextMeter,
    Shelf,
    UsageWarning,
    useCommands,
    useComposerStore,
    type CompactAction,
    type ComposerHandle
} from "@/features/composer";
import { WorkspacePicker } from "@/features/git";
import { harnessOf } from "@/features/models";
import { Skeleton, toast } from "@/ui";
import { useSettingsStore, type TranscriptWidth } from "@/features/settings";
import { useChatConfig } from "./config";
import { AgentUpdates } from "./AgentUpdates";
import { laneClassName, LaneFooter } from "./Lane";
import { TranscriptScroller } from "./TranscriptScroller";
import { useTranscriptTail } from "./useTranscriptTail";
import { AssistantMessage } from "./transcript/AssistantMessage";
import { ChatCwd, KnownFiles, LiveTasks } from "./transcript/context";
import { foldPath, fullPath, parseFileRef, resolveFileRef } from "./transcript/filePaths";
import { pathOf } from "./transcript/tools";
import type { ReplyTurn } from "./transcript/TurnChanges";
import { UserMessage } from "./transcript/UserMessage";
import { answer, queue, send, stop, useTranscript } from "./store";
import { setups, useChatSetup, useDraftSetup, type WorktreeSetup } from "./setup";
import { WorktreeDivider } from "./transcript/WorktreeDivider";
import { ContinuedDividers, HandoffDivider } from "./transcript/HandoffDivider";
import { forkChat, handOff, handoffBlocked } from "./handoff";
import { pendingInputs } from "./fold";
import { RequestShelf } from "./requests/RequestShelf";
import { BackgroundTasks } from "./BackgroundTasks";
import { autoCompactAt, isStaleForCompact, useCompactionSettings } from "./compaction";
import { IdleCompactNotice } from "./IdleCompactNotice";
import { QueueShelf } from "./QueueShelf";
import { SubagentView } from "./SubagentView";
import { currentTodos } from "./todos";
import { TodoShelf } from "./TodoShelf";
import { useWarmAgent } from "./warm";

const LANE_WIDTHS: Record<TranscriptWidth, string> = {
    narrow: "40rem",
    default: "48rem",
    wide: "64rem",
    full: "none"
};

const NO_TASKS: readonly BackgroundTask[] = [];
const NO_SECRETS: SecretRequest[] = [];
const NO_HANDOFFS: readonly Handoff[] = [];

/** How long the composer takes to move between the new-chat view's centre and a thread's foot. */
const MORPH_MS = 320;

/**
 * A pane's chat: its transcript with the composer under it, or,
 * in the new-chat view (and before a chat's first prompt), the composer
 * centred under a heading. Under the composer sits the folder the chat
 * works in: picked in the new-chat view, fixed once the chat exists.
 */
export function ChatView() {
    const pane = useChatPane();
    const chat = usePaneChat();
    const { messages, checkpoints, loaded } = useTranscript(pane.chatId);
    const busy = useWorking(chat?.id);
    const session = useSession(chat?.id);
    const newChatCwd = useChatsStore((s) => s.newChatCwd);
    // Where the agent works: a chat's worktree, else its folder.
    const cwd = (chat ? workDir(chat) : newChatCwd) ?? "";
    const workspace = useComposerStore((s) => s.newChatWorkspace);
    const base = useComposerStore((s) => s.newChatBase);
    const draftSetup = useDraftSetup();
    const chatSetup = useChatSetup(chat?.id);
    // The new-chat view's worktree being made, or why it couldn't be.
    const making = !chat && !!draftSetup && !draftSetup.error;
    const failedSetup = !chat ? draftSetup?.error && draftSetup : undefined;
    const known = useMemo(() => knownFiles(messages, cwd), [messages, cwd]);
    // The first message drawn: a long chat's older ones come in after it opens.
    const from = useTranscriptTail(chat?.id, messages.length);
    const turns = useMemo(() => turnsOf(chat?.id, checkpoints), [chat?.id, checkpoints]);
    const [restore, setRestore] = useState<RestoreRequest | null>(null);
    const [config, setConfig] = useChatConfig();
    useWarmAgent(chat?.id ?? null, cwd, config, busy);
    const lastReply = messages.findLast((m) => m.role === "assistant");
    const waiting = lastReply?.status === "streaming" ? pendingInputs(lastReply.parts) : [];
    const todos = currentTodos(messages);
    // The subagent thread shown in place of the chat's, if any.
    const openSpawn = pane.subagent.at(-1);

    // A conversation to carry on: another model hands it off.
    const hasPrompt = messages.some((m) => m.role === "user");
    const handoff =
        chat && hasPrompt
            ? {
                  blocked: handoffBlocked(busy, hasPrompt),
                  onHandoff: (next: ChatConfig, mode: HandoffMode) => void handOff(chat, next, mode)
              }
            : undefined;
    const handoffs = chat?.handoffs ?? NO_HANDOFFS;
    const topHandoff = handoffs.find((h) => !h.afterMessageId);
    const handoffsAfter = useMemo(() => {
        const after = new Map<string, Handoff[]>();
        for (const h of handoffs) {
            if (h.afterMessageId) after.set(h.afterMessageId, [...(after.get(h.afterMessageId) ?? []), h]);
        }
        return after;
    }, [handoffs]);

    // The rows' actions, by message id: the same functions while a reply
    // streams (and as the chat's context fills), so the rows that aren't
    // streaming skip rendering.
    const chatId = chat?.id;
    const onFork = useMemo(() => {
        if (chatId === undefined) return undefined;
        return (messageId: string) => {
            const current = useChatsStore.getState().chats.find((c) => c.id === chatId);
            return current && forkChat(current, messageId);
        };
    }, [chatId]);
    const onRestore = useMemo(() => {
        if (chatId === undefined) return undefined;
        return (promptId: string) => setRestore({ chatId, cwd, promptId });
    }, [chatId, cwd]);

    // The context meter's Compact: a started chat whose agent has `/compact`.
    const commands = useCommands(chat?.id ?? null, harnessOf(config), cwd);
    const compactAction: CompactAction | undefined =
        chat && commands.some((c) => c.kind === "command" && c.name === "compact")
            ? {
                  run: () => void send(chat.id, "/compact"),
                  // Nothing to compact yet, or the agent is mid-turn.
                  disabled: !lastReply || busy,
                  reason: busy ? "After this turn" : "Nothing to compact yet"
              }
            : undefined;
    const compaction = useCompactionSettings();

    // Back in a big Claude chat whose prompt cache expired: the next prompt
    // compacts first, unless the notice is switched to the full history.
    // Keyed by the chat's last message, so each idle spell starts out on.
    const now = useMinuteClock();
    const stale =
        compaction.idle === "on-return" && !!compactAction && !compactAction.disabled && isStaleForCompact(chat, now);
    const staleKey = `${chat?.id}:${chat?.lastMessageAt}`;
    const [keepFull, setKeepFull] = useState<string | null>(null);
    const compactFirst = stale && keepFull !== staleKey;

    const onSend = (prompt: string, attachments: Attachment[]) => {
        // The draft stays until there's somewhere to send it.
        if (!chat && !newChatCwd) {
            toast.error({ title: "Choose a folder first", description: "Pick where the agent should work." });
            return false;
        }
        if (compactFirst && !prompt.trimStart().startsWith("/")) {
            // The prompt waits in the queue until the compaction's turn ends.
            void send(pane.chatId, "/compact").then(() => send(pane.chatId, prompt, attachments));
            return;
        }
        void send(pane.chatId, prompt, attachments);
    };

    // Files dropped anywhere on the view go to the composer.
    const composerRef = useRef<ComposerHandle>(null);
    const [dragging, setDragging] = useState(false);

    const composer = (
        <>
            {failedSetup && (
                <div className="mb-3 px-1">
                    <WorktreeDivider setup={failedSetup} />
                </div>
            )}
            <Shelf>
                {chat && (
                    <ChatCwd value={cwd || undefined}>
                        <RequestShelf
                            key={chat.id}
                            inputs={waiting}
                            secrets={session?.secrets ?? NO_SECRETS}
                            onAnswer={(requestId, response) => answer(chat.id, requestId, response)}
                        />
                    </ChatCwd>
                )}
                <UsageWarning config={config} />
                {stale && chat?.lastMessageAt != null && (
                    <IdleCompactNotice
                        tokens={chat.context?.tokens ?? 0}
                        idleSince={chat.lastMessageAt}
                        now={now}
                        compactFirst={compactFirst}
                        onChange={(on) => setKeepFull(on ? null : staleKey)}
                    />
                )}
                {chat && todos && <TodoShelf key={`todos:${chat.id}`} todos={todos} working={busy} />}
                {session && (
                    <QueueShelf
                        key={session.chatId}
                        queued={session.queued}
                        held={session.held}
                        onEdit={(item) => void queue.edit(session.chatId, item)}
                        onSendNow={(id) => queue.sendNow(session.chatId, id)}
                        onCancel={(id) => queue.cancel(session.chatId, id)}
                    />
                )}
            </Shelf>
            <Composer
                ref={composerRef}
                dragging={dragging}
                chatId={chat?.id ?? null}
                cwd={cwd}
                config={config}
                onConfigChange={setConfig}
                handoff={handoff}
                onSend={onSend}
                onStop={chat && (() => void stop(chat.id))}
                busy={busy}
            />
            <div className="mt-1.5 flex items-center gap-1">
                <WorkspacePicker
                    chat={chat ?? null}
                    folder={(chat?.cwd ?? newChatCwd) || null}
                    cwd={cwd || null}
                    frozen={making}
                    onFolderChange={(path) => {
                        useChatsStore.getState().setNewChatCwd(path);
                        useComposerStore.getState().setNewChatBase(null);
                        setups.dismiss();
                    }}
                    workspace={workspace}
                    onWorkspaceChange={(next) => useComposerStore.getState().setNewChatWorkspace(next)}
                    base={base}
                    onBaseChange={(next) => useComposerStore.getState().setNewChatBase(next)}
                />
                <span className="ml-auto flex items-center gap-1">
                    {session && (
                        <BackgroundTasks
                            tasks={session.tasks}
                            messages={messages}
                            onStop={(taskId) => queue.stopTask(session.chatId, taskId)}
                        />
                    )}
                    <ContextMeter
                        context={chat?.context}
                        compact={compactAction}
                        autoCompactAt={autoCompactAt(chat?.config.harness, compaction.window, chat?.context?.window)}
                    />
                </span>
            </div>
        </>
    );

    // A worktree being made, then its chat until the prompt lands: the
    // prompt with the setup under it.
    const pendingSetup = making ? draftSetup : chat && messages.length === 0 ? chatSetup : undefined;

    // Nothing to show yet: the composer sits centred under a heading. A chat
    // still opening keeps the layout that was up, so the composer never
    // blinks out between the two; one opening in a new pane has none to keep,
    // so it starts as it will be: centred only if it was never prompted.
    const wantCentred = !pendingSetup && messages.length === 0;
    const settled = !!pendingSetup || !pane.chatId || loaded;
    // A chat whose messages haven't come: placeholders where they will be.
    const opening = !!chat && (holdLoading("chat") || (!loaded && messages.length === 0));
    const [centred, setCentred] = useState(wantCentred && (settled || (!!chat && chat.lastMessageAt == null)));
    const compact = useSettingsStore((s) => s.settings.chat.compactTranscript);
    const width = useSettingsStore((s) => s.settings.chat.transcriptWidth);
    const bottomRef = useRef<HTMLDivElement>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    // Where the composer was when the layout last flipped, for its morph.
    const fromRef = useRef<number | null>(null);
    // The flip waits for a commit of the old layout, so the composer can be
    // measured where it was; that commit is never painted.
    useLayoutEffect(() => {
        if (!settled || centred === wantCentred) return;
        fromRef.current = bottomRef.current?.getBoundingClientRect().top ?? null;
        setCentred(wantCentred);
    }, [settled, centred, wantCentred]);
    useLayoutEffect(() => {
        const el = bottomRef.current;
        const from = fromRef.current;
        fromRef.current = null;
        if (!el || from === null) return;
        const dy = from - el.getBoundingClientRect().top;
        if (!dy || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
            duration: MORPH_MS,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)"
        });
        // What the composer moves over (the transcript, or the heading) comes
        // in behind it, once it is most of the way there, rather than
        // standing under it from the first frame.
        const above = rootRef.current?.firstElementChild;
        if (above && above !== el) {
            above.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], {
                duration: MORPH_MS,
                easing: "ease-out"
            });
        }
    }, [centred]);

    let top: ReactNode;
    if (centred) {
        top = (
            <div className="flex min-h-0 flex-1 flex-col justify-end">
                {topHandoff ? (
                    // A new chat continuing another: where it came from.
                    <div className={cn(laneClassName, "mb-6 px-6")}>
                        <HandoffDivider handoff={topHandoff} />
                    </div>
                ) : (
                    <h1 className="mb-6 text-center text-lg font-medium text-text">What should we build?</h1>
                )}
            </div>
        );
    } else if (pendingSetup) {
        top = (
            <TranscriptScroller>
                <PendingPrompt setup={pendingSetup} />
                <WorktreeDivider setup={pendingSetup} worktree={chat?.worktree} />
            </TranscriptScroller>
        );
    } else {
        top = (
            <ChatCwd value={cwd || undefined}>
                <KnownFiles value={known}>
                    <LiveTasks value={session?.tasks ?? NO_TASKS}>
                        {opening ? (
                            <TranscriptSkeleton />
                        ) : openSpawn ? (
                            <SubagentView id={openSpawn} messages={messages} />
                        ) : (
                            <TranscriptScroller
                                key={chat?.id}
                                id={chat?.id}
                                minimap={messages}
                                partial={from > 0}
                            >
                                {/* A new chat's, continuing another, on top. */}
                                {topHandoff && from === 0 && <HandoffDivider handoff={topHandoff} />}
                                {messages.map((message, at) => at >= from && (
                                    <TranscriptRow
                                        key={message.id}
                                        message={message}
                                        onFork={onFork}
                                        turn={turns.byReply.get(message.id)}
                                        onRestore={turns.prompts.has(message.id) ? onRestore : undefined}
                                        restoreBlocked={busy}
                                        // The chat's worktree, under its first prompt.
                                        worktree={at === 0 ? chat?.worktree : undefined}
                                        setup={at === 0 ? chatSetup : undefined}
                                        handoffs={handoffsAfter.get(message.id)}
                                    />
                                ))}
                                {chat && <ContinuedDividers chatId={chat.id} />}
                            </TranscriptScroller>
                        )}
                    </LiveTasks>
                </KnownFiles>
            </ChatCwd>
        );
    }

    // The composer keeps its place in the tree across the layouts, so it
    // stays mounted (focus, caret) while it moves.
    return (
        // A chat brings its header (h-10) in above this view: the extra foot
        // keeps the centred composer where it is without one, so it doesn't
        // jump as the header comes in ahead of the morph. Side by side, the
        // new-chat view has a header too.
        <div
            ref={rootRef}
            // The `compact:` variant's switch (`src/index.css`).
            data-compact={compact || undefined}
            style={{ "--lane-width": LANE_WIDTHS[width] } as CSSProperties}
            // Only while the composer is up (not over a subagent's thread).
            onDragOver={(event) => {
                if (!carriesFiles(event) || !composerRef.current) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                setDragging(true);
            }}
            onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={(event) => {
                if (!carriesFiles(event) || !composerRef.current) return;
                event.preventDefault();
                setDragging(false);
                void composerRef.current.attach(Array.from(event.dataTransfer.files));
            }}
            className={cn("relative flex h-full w-full flex-col", centred && (chat || pane.split ? "pb-26" : "pb-16"))}
        >
            {top}
            {(centred || pendingSetup || !openSpawn || opening) && (
                <LaneFooter key="composer" ref={bottomRef}>
                    {composer}
                </LaneFooter>
            )}
            {centred && <div className="flex-1" />}
            {centred && !chat && <AgentUpdates />}
            <RestoreDialog request={restore} onClose={() => setRestore(null)} />
        </div>
    );
}

/** The placeholder turns: how many lines each prompt takes, then its reply's lines (%). */
const SKELETON_TURNS: [prompt: number, reply: number[]][] = [
    [1, [92, 100, 84, 96, 58]],
    [2, [100, 88, 95, 71]],
    [1, [96, 100, 90, 100, 82, 44]]
];

/** A chat whose messages haven't come: prompts as blocks across the lane, replies' lines under them. */
function TranscriptSkeleton() {
    return (
        <Skeleton.Group
            label="Opening chat"
            // The scroller's padding and gutter, so nothing shifts when the messages take over.
            className="min-h-0 flex-1 overflow-hidden px-6 [scrollbar-gutter:stable_both-edges]"
        >
            <div className={cn(laneClassName, "flex flex-col gap-5 py-6 compact:gap-3 compact:py-4")}>
                {SKELETON_TURNS.map(([prompt, reply], turn) => (
                    <Fragment key={turn}>
                        {/* A prompt's block: its lines at 22px (20px compact) and its padding. */}
                        <Skeleton
                            className={cn(
                                "w-full rounded-lg",
                                prompt > 1 ? "h-16 compact:h-14" : "h-[42px] compact:h-9"
                            )}
                        />
                        <div className="flex flex-col gap-2.5">
                            {reply.map((width, line) => (
                                <Skeleton key={line} className="h-3.5 rounded-sm" style={{ width: `${width}%` }} />
                            ))}
                        </div>
                    </Fragment>
                ))}
            </div>
        </Skeleton.Group>
    );
}

/** The first prompt while its chat's worktree is made: there's no chat to show it in yet. */
function PendingPrompt({ setup }: { setup: WorktreeSetup }) {
    const message = useMemo<Message>(
        () => ({
            id: "pending",
            role: "user",
            parts: [{ kind: "text", id: "pending", text: setup.prompt }],
            attachments: setup.attachments,
            createdAt: setup.startedAt
        }),
        [setup.prompt, setup.attachments, setup.startedAt]
    );
    return <MessageView message={message} />;
}

/** A chat's turns with checkpoints: by their replies, and the prompts that started them. */
function turnsOf(chatId: string | undefined, checkpoints: TurnCheckpoint[]) {
    const byReply = new Map<string, ReplyTurn>();
    const prompts = new Set<string>();
    checkpoints.forEach((checkpoint, at) => {
        if (!chatId) return;
        const latest = at === checkpoints.length - 1;
        byReply.set(checkpoint.messageId, { chatId, checkpoint, number: at + 1, latest });
        if (checkpoint.promptId) prompts.add(checkpoint.promptId);
    });
    return { byReply, prompts };
}

const NO_FILES: ReadonlySet<string> = new Set();

/** Each message's files, by its parts: only a reply that changed is scanned again. */
const filesOfParts = new WeakMap<Message["parts"], { cwd: string; files: string[] }>();

/** The set last given for a chat, by its first message. */
const knownOf = new WeakMap<Message, ReadonlySet<string>>();

/**
 * Every file the chat's agent read or changed, by `foldPath` of its absolute
 * path. The same set as last time while those stay the same, so what reads
 * it (`KnownFiles`) doesn't render again as a reply streams.
 */
function knownFiles(messages: Message[], cwd: string): ReadonlySet<string> {
    const first = messages[0];
    if (!first) return NO_FILES;
    const known = new Set<string>();
    for (const message of messages) {
        for (const file of filesOf(message.parts, cwd)) known.add(file);
    }
    const last = knownOf.get(first);
    if (last && last.size === known.size && [...known].every((file) => last.has(file))) return last;
    knownOf.set(first, known);
    return known;
}

function filesOf(parts: Message["parts"], cwd: string): string[] {
    const cached = filesOfParts.get(parts);
    if (cached?.cwd === cwd) return cached.files;
    const files: string[] = [];
    for (const part of parts) {
        if (part.kind !== "tool") continue;
        const path = pathOf(part.call);
        const ref = path && parseFileRef(path);
        const target = ref && resolveFileRef(cwd || undefined, ref);
        if (target) files.push(foldPath(fullPath(target)));
    }
    filesOfParts.set(parts, { cwd, files });
    return files;
}

/**
 * One message of the transcript, with the dividers under it. Memoized: while
 * a reply streams only its row changes, so the rest skip rendering.
 */
const TranscriptRow = memo(function TranscriptRow({
    message,
    onFork,
    turn,
    onRestore,
    restoreBlocked,
    worktree,
    setup,
    handoffs
}: {
    message: Message;
    onFork?: (messageId: string) => unknown;
    turn?: ReplyTurn;
    onRestore?: (promptId: string) => void;
    restoreBlocked: boolean;
    /** The chat's, under its first prompt. */
    worktree?: Worktree;
    setup?: WorktreeSetup | null;
    /** Those that came after this message. */
    handoffs?: readonly Handoff[];
}) {
    return (
        <div
            // A turn starts here, for the minimap.
            data-turn={message.role === "user" ? message.id : undefined}
            className={cn(
                "flex flex-col gap-5 compact:gap-3",
                // Off screen, a finished message skips layout and paint. It
                // clips what it paints, so it reaches past its content
                // (hover rows, focus rings) by as much as it pads.
                message.status !== "streaming" &&
                    "-m-3 p-3 [contain-intrinsic-size:auto_240px] [content-visibility:auto]"
            )}
        >
            <MessageView
                message={message}
                onFork={onFork && (() => onFork(message.id))}
                turn={turn}
                onRestore={onRestore && (() => onRestore(message.id))}
                restoreBlocked={restoreBlocked}
            />
            {worktree && <WorktreeDivider setup={setup} worktree={worktree} />}
            {handoffs?.map((h) => <HandoffDivider key={h.id} handoff={h} />)}
        </div>
    );
});

function MessageView({
    message,
    onFork,
    turn,
    onRestore,
    restoreBlocked
}: {
    message: Message;
    onFork?: () => unknown;
    /** The turn a reply is of. */
    turn?: ReplyTurn;
    /** Puts the files back to how a prompt found them. */
    onRestore?: () => void;
    restoreBlocked?: boolean;
}) {
    return message.role === "user" ? (
        <div className="flex flex-col">
            <UserMessage message={message} onRestore={onRestore} restoreBlocked={restoreBlocked} />
        </div>
    ) : (
        <AssistantMessage message={message} onFork={onFork} turn={turn} />
    );
}
