import type { KeyboardEvent } from "react";
import { isShortcutOf } from "@/keybindings";
import { panelTabs } from "./store";

/**
 * For a tab's view (focusable, so it gets the keys): the close-tab shortcut
 * pressed in it closes tab `id`, not the chat's. True when it did.
 */
export function closeTabOnShortcut(event: KeyboardEvent, id: string): boolean {
    if (!isShortcutOf(event.nativeEvent, "closeTab")) return false;
    event.preventDefault();
    panelTabs.close(id);
    return true;
}
