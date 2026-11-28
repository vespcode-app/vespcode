import { useRef } from "react";
import { chats, UNTITLED } from "@/features/chats";
import type { Chat } from "@/proto";
import { useInlineRename } from "@/ui";
import { warn } from "./rows";

/**
 * A chat's title edited in place (a sidebar row, the chat's header): Enter
 * or leaving saves, Escape cancels, a blank title keeps the current one.
 * Spread the result on the `<input>`.
 */
export function useChatRename(chat: Chat, onDone: () => void) {
    const { finish, value, inputProps } = useInlineRename({
        onEnter: () => end(true),
        onEscape: () => end(false),
        onBlur: () => end(true)
    });

    const end = (save: boolean) =>
        finish(() => {
            const next = value();
            if (save && next && next !== chat.title) chats.rename(chat.id, next).catch(warn);
            onDone();
        });

    return {
        ...inputProps,
        defaultValue: chat.title ?? "",
        placeholder: UNTITLED,
        "aria-label": "Chat title",
        spellCheck: false
    };
}

/**
 * Rename from a menu puts the caret in the field; the closing menu mustn't
 * take it back. Call `keep` as the rename starts, and pass `finalFocus` to
 * the menu's content.
 */
export function useKeepFocus() {
    const kept = useRef(false);
    return {
        keep: () => {
            kept.current = true;
        },
        finalFocus: () => {
            const keep = kept.current;
            kept.current = false;
            return !keep;
        }
    };
}
