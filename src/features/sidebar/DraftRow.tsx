import { NotePencilIcon, XIcon } from "@phosphor-icons/react";
import { chats, UNTITLED, useChatsStore } from "@/features/chats";
import { composer } from "@/features/composer";
import { cn } from "@/lib/cn";
import type { NewChatDraft } from "./drafts";
import { ROW_ACTION, rowClassName } from "./rows";

/**
 * A new chat's unsent prompt, listed where the chat will land so it can be
 * picked up again. A click opens it in the new-chat view; ✕ (on hover)
 * throws it away. The open one shows blank too, as the chat being started.
 */
export function DraftRow({ draft }: { draft: NewChatDraft }) {
    const active = useChatsStore((s) => s.activeChatId === null) && draft.open;
    const blank = !draft.text && !draft.files;
    const label =
        draft.text.split("\n", 1)[0] || (blank ? UNTITLED : draft.files === 1 ? "1 file" : `${draft.files} files`);

    return (
        <div className="group/chat relative">
            <button
                type="button"
                onClick={() => chats.openDraft(draft.key)}
                aria-current={active ? "page" : undefined}
                className={rowClassName(active)}
            >
                <span className="flex w-4 shrink-0 justify-center">
                    <NotePencilIcon className="size-3 shrink-0 text-muted" />
                </span>
                <span className={cn("min-w-0 flex-1 truncate", blank && "text-muted", !blank && "group-hover/chat:pr-5")}>
                    {label}
                </span>
            </button>
            {!blank && (
                <button
                    type="button"
                    onClick={() => composer.discardDraft(draft.key)}
                    aria-label={`Discard draft “${label}”`}
                    className={cn(ROW_ACTION, "right-1.5 group-hover/chat:opacity-100")}
                >
                    <XIcon className="size-3" weight="bold" />
                </button>
            )}
        </div>
    );
}
