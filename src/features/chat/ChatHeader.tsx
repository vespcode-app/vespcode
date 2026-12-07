import { useState } from "react";
import { CaretDownIcon, NotePencilIcon, SquareSplitHorizontalIcon, XIcon } from "@phosphor-icons/react";
import type { Chat } from "@/proto";
import { cn } from "@/lib/cn";
import { useChatPane, usePaneChat } from "@/features/chats/pane";
import { chats, chatTitle, UNTITLED } from "@/features/chats/store";
import { HarnessMark } from "@/features/models";
import { ChatMenuItems, DeleteChatDialog, useChatRename, useKeepFocus } from "@/features/sidebar";
import { tabs, useCanSplit } from "@/features/tabs/store";
import { IconButton, Menu } from "@/ui";
import { useTranscript } from "./store";
import { findSpawnIn, subagentName } from "./transcript/subagents";

/**
 * A pane's head while a chat is open in it, or others are beside it: the
 * chat's title after its agent's mark, then the subagent threads open in it,
 * `title / a / b`. Each crumb but the last steps back out to it. With no
 * subagent open, the title opens the chat's menu (the sidebar row's "⋯");
 * Rename edits it in place. At its end, what splits the pane and closes it;
 * of several side by side, those without the focus are dimmed.
 */
export function ChatHeader() {
    const pane = useChatPane();
    const chat = usePaneChat();
    const canSplit = useCanSplit(pane.tabId);
    if (!chat && !pane.split) return null;
    return (
        <header className="flex h-10 min-w-0 shrink-0 items-center gap-1 border-b border-border/80 pr-2 pl-3">
            <div
                className={cn(
                    "flex min-w-0 flex-1 items-center gap-1.5 transition-opacity duration-150",
                    pane.split && !pane.focused && "opacity-55"
                )}
            >
                {chat ? (
                    <Crumbs chat={chat} path={pane.subagent} />
                ) : (
                    <>
                        <NotePencilIcon className="size-3.5 shrink-0 text-muted" />
                        <h1 className="truncate text-[13px] font-medium text-text">{UNTITLED}</h1>
                    </>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
                {canSplit && (
                    <IconButton label="Split" shortcut="splitChat" onClick={tabs.split} className="size-7">
                        <SquareSplitHorizontalIcon className="size-4" />
                    </IconButton>
                )}
                {pane.split && (
                    <IconButton label="Close pane" onClick={() => tabs.unsplit(pane.tabId)} className="size-7">
                        <XIcon className="size-4" />
                    </IconButton>
                )}
            </div>
        </header>
    );
}

function Crumbs({ chat, path }: { chat: Chat; path: string[] }) {
    const { messages } = useTranscript(chat.id);
    const crumbs = [
        chatTitle(chat),
        ...path.map((id) => {
            const found = findSpawnIn(messages, id);
            return found ? subagentName(found.spawn) : "Subagent";
        })
    ];
    return (
        <>
            {/* With no subagent open, the title's menu carries the mark. */}
            {path.length > 0 && <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />}
            {crumbs.map((name, depth) => {
                const last = depth === crumbs.length - 1;
                return (
                    <span
                        key={depth}
                        className={cn("flex min-w-0 items-center gap-1.5 text-[13px]", !last && "max-w-[40%] shrink")}
                    >
                        {depth > 0 && <span className="shrink-0 text-muted opacity-50">/</span>}
                        {last && depth === 0 ? (
                            <TitleMenu chat={chat} title={name} />
                        ) : last ? (
                            <h1 className="truncate font-medium text-text">{name}</h1>
                        ) : (
                            <button
                                type="button"
                                onClick={() => chats.openSubagentDepth(depth)}
                                className="cursor-pointer truncate rounded-sm text-muted outline-none transition-colors duration-150 hover:text-text focus-visible:text-text"
                            >
                                {name}
                            </button>
                        )}
                    </span>
                );
            })}
        </>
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
                <span className="-mx-1.5 flex h-7 min-w-0 items-center gap-2 rounded-md border border-muted/60 px-1.5">
                    <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />
                    <TitleField key={chat.id} chat={chat} onDone={() => setRenaming(false)} />
                </span>
            ) : (
                <Menu>
                    <Menu.Trigger
                        aria-label={`Options for ${title}`}
                        className={cn(
                            "-mx-1.5 flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-text outline-none",
                            "transition-colors duration-150 hover:bg-hover focus-visible:bg-hover data-[popup-open]:bg-hover"
                        )}
                    >
                        <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />
                        <h1 className="truncate font-medium">{title}</h1>
                        <CaretDownIcon className="-ml-1 size-3 shrink-0 text-muted" />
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
            className="w-72 min-w-0 bg-transparent text-[13px] font-medium text-text outline-none placeholder:text-muted"
        />
    );
}
