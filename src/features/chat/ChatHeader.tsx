import { useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import type { Chat } from "@/proto";
import { cn } from "@/lib/cn";
import { chats, chatTitle, useActiveChat, useChatsStore } from "@/features/chats/store";
import { HarnessMark } from "@/features/models";
import { ChatMenuItems, DeleteChatDialog, useChatRename, useKeepFocus } from "@/features/sidebar";
import { Menu } from "@/ui";
import { useChatStore } from "./store";
import { findSpawnIn, subagentName } from "./transcript/subagents";

/**
 * The main column's head while a chat is open: its title after its agent's
 * mark, then the subagent threads open in it, `title / a / b`. Each crumb
 * but the last steps back out to it. With no subagent open, the title opens
 * the chat's menu (the sidebar row's "⋯"); Rename edits it in place.
 */
export function ChatHeader() {
    const chat = useActiveChat();
    const messages = useChatStore((s) => s.messages);
    const path = useChatsStore((s) => s.subagent);
    if (!chat) return null;
    const crumbs = [
        chatTitle(chat),
        ...path.map((id) => {
            const found = findSpawnIn(messages, id);
            return found ? subagentName(found.spawn) : "Subagent";
        })
    ];
    return (
        <header className="flex h-9 min-w-0 shrink-0 items-center gap-1.5 px-3">
            {/* With no subagent open, the title's menu carries the mark. */}
            {path.length > 0 && <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />}
            {crumbs.map((name, depth) => {
                const last = depth === crumbs.length - 1;
                return (
                    <span
                        key={depth}
                        className={cn("flex min-w-0 items-center gap-1.5 text-[13px]", !last && "max-w-[40%] shrink")}
                    >
                        {depth > 0 && <span className="shrink-0 text-muted/60">/</span>}
                        {last && depth === 0 ? (
                            <TitleMenu chat={chat} title={name} />
                        ) : last ? (
                            <h1 className="truncate text-text">{name}</h1>
                        ) : (
                            <button
                                type="button"
                                onClick={() => chats.openSubagentDepth(depth)}
                                className="cursor-pointer truncate text-muted transition-colors hover:text-text"
                            >
                                {name}
                            </button>
                        )}
                    </span>
                );
            })}
        </header>
    );
}

/** The header's title as the chat's menu: Rename (in place), Pin, Archive, Delete. */
function TitleMenu({ chat, title }: { chat: Chat; title: string }) {
    const [renaming, setRenaming] = useState(false);
    const [deleting, setDeleting] = useState<Chat | null>(null);
    const { keep, finalFocus } = useKeepFocus();

    return (
        <>
            {renaming ? (
                <span className="-mx-1.5 flex h-6 min-w-0 items-center gap-1.5 rounded-md bg-raised px-1.5 ring-1 ring-border">
                    <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />
                    <TitleField key={chat.id} chat={chat} onDone={() => setRenaming(false)} />
                </span>
            ) : (
                <Menu>
                    <Menu.Trigger
                        aria-label={`Options for ${title}`}
                        className={cn(
                            "-mx-1.5 flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-text outline-none",
                            "transition-colors hover:bg-hover focus-visible:bg-hover data-[popup-open]:bg-hover"
                        )}
                    >
                        <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />
                        <h1 className="truncate">{title}</h1>
                        <CaretDownIcon className="-ml-0.5 size-3 shrink-0 text-muted" weight="bold" />
                    </Menu.Trigger>
                    <Menu.Content finalFocus={finalFocus} className="w-48 min-w-0">
                        <ChatMenuItems
                            chat={chat}
                            onRename={() => {
                                keep();
                                setRenaming(true);
                            }}
                            onDelete={() => setDeleting(chat)}
                        />
                    </Menu.Content>
                </Menu>
            )}
            <DeleteChatDialog chat={deleting} onClose={() => setDeleting(null)} />
        </>
    );
}

/** The header's title, editable: Enter or leaving saves, Escape cancels. */
function TitleField({ chat, onDone }: { chat: Chat; onDone: () => void }) {
    const inputProps = useChatRename(chat, onDone);
    return (
        <input
            {...inputProps}
            className="w-72 min-w-0 bg-transparent text-[13px] text-text outline-none placeholder:text-muted/75"
        />
    );
}
