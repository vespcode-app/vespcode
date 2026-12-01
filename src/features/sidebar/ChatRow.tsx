import { useState } from "react";
import {
    ArchiveIcon,
    ArrowCounterClockwiseIcon,
    ArrowsInLineVerticalIcon,
    ArrowsOutLineVerticalIcon,
    ArrowsSplitIcon,
    CaretRightIcon,
    ChatsIcon,
    DotsThreeIcon,
    NotePencilIcon,
    PencilSimpleIcon,
    PushPinIcon,
    PushPinSlashIcon,
    SquareSplitHorizontalIcon,
    TabsIcon,
    TrashIcon
} from "@phosphor-icons/react";
import { activity, chats, chatTitle, useChatsStore, useWorking } from "@/features/chats";
import { handOff, handoffBlocked } from "@/features/chat/handoff";
import { useHasDraft } from "@/features/composer/store";
import { HarnessMark } from "@/features/models";
import { tabs, useRoomBeside } from "@/features/tabs/store";
import { cn } from "@/lib/cn";
import { timeAgo, useMinuteClock } from "@/lib/time";
import type { Chat } from "@/proto";
import { ContextMenu, Menu, Tooltip } from "@/ui";
import { ChatCard } from "./ChatCard";
import { useChatRename, useKeepFocus } from "./rename";
import { ROW_ACTION, rowClassName, warn } from "./rows";
import { STATUS, type ChatStatus, type LiveStatus } from "./status";
import { useSidebarStore } from "./store";

/** A chat forked from another's reply: that chat's messages are copied in (`Handoff`). */
const isFork = (chat: Chat) => !!chat.handoffs?.[0]?.fromChatId && !!chat.handoffs[0].afterMessageId;

/** How long the pointer rests on a row before its card shows. */
export const CARD_DWELL = 300;

/**
 * One chat in the sidebar: its provider's mark, its title (a split after it
 * for a fork, a pin when pinned), then "Needs you" while it waits on the user, else the time
 * since its last activity, with a dot while it has unread replies. The title
 * shimmers while it works. Idle chats are dimmed, so the others stand out.
 * The "⋯" button (on hover, over the status) and a right-click open the
 * same menu: Open in new tab or beside, Rename (in place), Pin, Archive, Delete. A
 * click shows it in the shown tab; with Ctrl/Cmd, or the middle button, it
 * opens in a tab of its own behind that one. Resting on it shows
 * its card (`ChatCard`) beside the sidebar; a click or a menu hides it.
 * `nested` indents a chat an agent started under its parent's row. A chat
 * with such chats under it (`kids`) hides or shows them from a caret over
 * its mark (on hover) or its menu; hidden, a "+N" after the title counts
 * them, with a dot for what they're doing.
 */
export function ChatRow({
    chat,
    status,
    onDelete,
    nested = false,
    kids = 0,
    folded = false,
    tucked = 0,
    tuckedStatuses = []
}: {
    chat: Chat;
    status: ChatStatus;
    onDelete: (chat: Chat) => void;
    nested?: boolean;
    /** How many chats sit under it; with any, it can hide them. */
    kids?: number;
    /** Whether the user hid those. */
    folded?: boolean;
    /** How many that hides, and what they're doing, most urgent first. */
    tucked?: number;
    tuckedStatuses?: LiveStatus[];
}) {
    const toggleFolded = useSidebarStore((s) => s.toggleFolded);
    const fold = kids > 0 ? { folded, toggle: () => toggleFolded(chat.id) } : undefined;
    const active = useChatsStore((s) => s.activeChatId === chat.id);
    const renaming = useSidebarStore((s) => s.renaming === chat.id);
    const setRenaming = useSidebarStore((s) => s.setRenaming);
    const { keep, finalFocus } = useKeepFocus();
    const [menuOpen, setMenuOpen] = useState(false);
    const [contextOpen, setContextOpen] = useState(false);

    const title = chatTitle(chat);

    const startRename = () => {
        keep();
        setRenaming(chat.id);
    };

    const items = (
        <ChatMenuItems chat={chat} onRename={startRename} onDelete={() => onDelete(chat)} fold={fold} />
    );

    return (
        <Tooltip disabled={renaming || menuOpen || contextOpen} disableHoverablePopup>
            <ContextMenu onOpenChange={setContextOpen}>
                <ContextMenu.Trigger
                    // The whole row triggers the card, "⋯" included.
                    render={<Tooltip.Trigger delay={CARD_DWELL} closeOnClick render={<div />} />}
                    className="group/chat relative"
                >
                    {renaming ? (
                        <RenameField chat={chat} nested={nested} onDone={() => setRenaming(null)} />
                    ) : (
                        <button
                            type="button"
                            // As a browser's links: Ctrl/Cmd or the middle button opens a tab behind the shown one.
                            onClick={(event) => {
                                if (event.ctrlKey || event.metaKey) tabs.open(chat.id, true);
                                else chats.select(chat.id);
                            }}
                            onAuxClick={(event) => {
                                if (event.button === 1) tabs.open(chat.id, true);
                            }}
                            // Middle-click would otherwise start autoscroll.
                            onMouseDown={(event) => {
                                if (event.button === 1) event.preventDefault();
                            }}
                            aria-current={active ? "page" : undefined}
                            className={cn(
                                rowClassName(active),
                                // Idle chats step back; the open one and those doing something don't.
                                !active && (status === "idle" ? "text-text/70" : "text-text"),
                                nested && "pl-6",
                                "group-has-[[data-popup-open]]/chat:bg-raised"
                            )}
                        >
                            <span
                                className={cn(
                                    "flex w-4 shrink-0 justify-center",
                                    // The fold's caret takes its place.
                                    fold && "group-hover/chat:invisible group-has-[[data-fold]:focus-visible]/chat:invisible"
                                )}
                            >
                                <HarnessMark harness={chat.config.harness} className="size-3 shrink-0" />
                            </span>
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span
                                    className={cn(
                                        "min-w-0 truncate",
                                        !chat.title && "text-muted",
                                        status === "unread" && "font-medium",
                                        // Light sweeps across a dimmed title while it works.
                                        status === "working" && "shimmer text-muted"
                                    )}
                                >
                                    {title}
                                </span>
                                {isFork(chat) && (
                                    <ArrowsSplitIcon
                                        role="img"
                                        aria-label="Fork"
                                        className="size-3 shrink-0 text-muted/75"
                                    />
                                )}
                                {chat.pinnedAt != null && (
                                    <PushPinIcon
                                        weight="fill"
                                        role="img"
                                        aria-label="Pinned"
                                        className="size-2.5 shrink-0 text-muted/75"
                                    />
                                )}
                                {tucked > 0 && (
                                    <span
                                        title={`${tucked} hidden ${tucked === 1 ? "chat" : "chats"}`}
                                        className="flex shrink-0 items-center gap-1 text-[11px] text-muted/75 tabular-nums"
                                    >
                                        +{tucked}
                                        {tuckedStatuses.map((s) => (
                                            <span
                                                key={s}
                                                role="img"
                                                aria-label={STATUS[s].label}
                                                className={cn("size-1.5 rounded-full", STATUS[s].className)}
                                            />
                                        ))}
                                    </span>
                                )}
                            </span>
                            <span
                                className={cn(
                                    "flex min-w-7 shrink-0 items-center justify-end gap-1.5 text-[11px]",
                                    "group-hover/chat:invisible group-has-[[data-popup-open]]/chat:invisible"
                                )}
                            >
                                <RowStatus chat={chat} status={status} />
                            </span>
                        </button>
                    )}

                    {!renaming && fold && (
                        <button
                            type="button"
                            data-fold
                            onClick={fold.toggle}
                            aria-expanded={!folded}
                            aria-label={`${folded ? "Show" : "Hide"} the chats ${title} started`}
                            className={cn(
                                ROW_ACTION,
                                // Over the provider's mark.
                                "left-1.5 group-hover/chat:opacity-100"
                            )}
                        >
                            <CaretRightIcon
                                weight="bold"
                                className={cn("size-2.5 transition-transform duration-150", !folded && "rotate-90")}
                            />
                        </button>
                    )}

                    {!renaming && (
                        <Menu onOpenChange={setMenuOpen}>
                            <Menu.Trigger
                                aria-label={`Options for ${title}`}
                                className={cn(
                                    ROW_ACTION,
                                    // Over the status, which hides on hover.
                                    "right-1.5 group-hover/chat:opacity-100",
                                    "data-[popup-open]:bg-border data-[popup-open]:text-text data-[popup-open]:opacity-100"
                                )}
                            >
                                <DotsThreeIcon className="size-3.5" weight="bold" />
                            </Menu.Trigger>
                            <Menu.Content
                                side="right"
                                align="start"
                                sideOffset={8}
                                finalFocus={finalFocus}
                                className="w-48 min-w-0"
                            >
                                {items}
                            </Menu.Content>
                        </Menu>
                    )}
                </ContextMenu.Trigger>
                <ContextMenu.Content finalFocus={finalFocus} className="w-48 min-w-0">
                    {items}
                </ContextMenu.Content>
            </ContextMenu>
            <Tooltip.Content
                side="right"
                sideOffset={10}
                collisionPadding={12}
                className="w-[284px] max-w-none p-3 font-normal"
            >
                <ChatCard
                    chat={chat}
                    title={title}
                    working={status === "working"}
                    asking={status === "asking"}
                />
            </Tooltip.Content>
        </Tooltip>
    );
}

/**
 * A row's right end: what the chat is doing, else when it was last active;
 * a pencil in that place while an unsent prompt waits in its composer.
 */
function RowStatus({ chat, status }: { chat: Chat; status: ChatStatus }) {
    const now = useMinuteClock();
    const drafted = useHasDraft(chat.id);
    const shown = useChatsStore((s) => s.activeChatId === chat.id);
    if (status === "asking") {
        return (
            <>
                <span className={cn("size-1.5 rounded-full", STATUS.asking.className)} />
                <span className="font-medium text-warning">{STATUS.asking.label}</span>
            </>
        );
    }
    return (
        <>
            {status === "unread" && (
                <span
                    role="img"
                    aria-label={STATUS.unread.label}
                    className={cn("size-1.5 rounded-full", STATUS.unread.className)}
                />
            )}
            {drafted && !shown ? (
                <NotePencilIcon role="img" aria-label="Draft" className="size-3 text-muted" />
            ) : (
                <span className={cn("tabular-nums", status === "unread" ? "text-text/85" : "text-muted/75")}>
                    {timeAgo(activity(chat), now)}
                </span>
            )}
        </>
    );
}

/** A chat's menu: Open in new tab or beside the shown one (unless it is that), Rename, Pin, Archive, Delete. The sidebar's rows and the chat's header share it. */
export function ChatMenuItems({
    chat,
    onRename,
    onDelete,
    fold
}: {
    chat: Chat;
    onRename: () => void;
    onDelete: () => void;
    /** In the sidebar, for a chat with chats under it: hides or shows them. */
    fold?: { folded: boolean; toggle: () => void };
}) {
    const pinned = chat.pinnedAt != null;
    // A new chat carries this one on, with a summary of it.
    const working = useWorking(chat.id);
    const blocked = handoffBlocked(working, chat.lastMessageAt != null);
    const shown = useChatsStore((s) => s.activeChatId === chat.id);
    const room = useRoomBeside();
    return (
        <>
            {!shown && (
                <Menu.Item onClick={() => tabs.open(chat.id)}>
                    <TabsIcon />
                    Open in new tab
                </Menu.Item>
            )}
            {!shown && (
                <Menu.Item disabled={!room} onClick={() => tabs.openBeside(chat.id)}>
                    <SquareSplitHorizontalIcon />
                    Open beside
                </Menu.Item>
            )}
            <Menu.Item onClick={onRename}>
                <PencilSimpleIcon />
                Rename
            </Menu.Item>
            <Menu.Item disabled={!!blocked} onClick={() => void handOff(chat, chat.config, "newChat")}>
                <ChatsIcon />
                Continue in new chat
            </Menu.Item>
            {!chat.archived && (
                <Menu.Item onClick={() => chats.setPinned(chat.id, !pinned).catch(warn)}>
                    {pinned ? <PushPinSlashIcon /> : <PushPinIcon />}
                    {pinned ? "Unpin" : "Pin"}
                </Menu.Item>
            )}
            {fold && (
                <Menu.Item onClick={fold.toggle}>
                    {fold.folded ? <ArrowsOutLineVerticalIcon /> : <ArrowsInLineVerticalIcon />}
                    {fold.folded ? "Show started chats" : "Hide started chats"}
                </Menu.Item>
            )}
            <Menu.Item onClick={() => chats.setArchived(chat.id, !chat.archived).catch(warn)}>
                {chat.archived ? (
                    <ArrowCounterClockwiseIcon />
                ) : (
                    <ArchiveIcon />
                )}
                {chat.archived ? "Unarchive" : "Archive"}
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item variant="destructive" onClick={onDelete}>
                <TrashIcon />
                Delete…
            </Menu.Item>
        </>
    );
}

/** The title in place, editable: Enter or leaving saves, Escape cancels. */
function RenameField({ chat, nested, onDone }: { chat: Chat; nested: boolean; onDone: () => void }) {
    const inputProps = useChatRename(chat, onDone);
    return (
        <div
            className={cn(
                "flex h-7 items-center gap-2 rounded-md bg-raised pr-1.5 pl-2 ring-1 ring-border",
                nested && "pl-6"
            )}
        >
            <span className="flex w-4 shrink-0 justify-center">
                <HarnessMark harness={chat.config.harness} className="size-3 shrink-0" />
            </span>
            <input
                {...inputProps}
                className="min-w-0 flex-1 bg-transparent text-xs text-text outline-none placeholder:text-muted/75"
            />
        </div>
    );
}
