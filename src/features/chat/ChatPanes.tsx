import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ChatPaneContext, type ChatPane } from "@/features/chats/pane";
import { useChatsStore } from "@/features/chats/store";
import { tabs, usePanes, type Pane } from "@/features/tabs";
import { useTabsStore } from "@/features/tabs/store";
import { PANE_MIN_WIDTH, useLayoutStore } from "@/layout/store";
import { ChatHeader } from "./ChatHeader";
import { ChatView } from "./ChatView";
import { watchChat } from "./store";

/**
 * The main column: the shown tab's chat, or the tabs side by side with it,
 * each in a pane of its own. The lines between them drag.
 */
export function ChatPanes() {
    const panes = usePanes();
    const slots = useSlots(panes.map((p) => p.tabId));
    return panes.map((pane, at) => (
        <PaneView key={slots[pane.tabId]} pane={pane} split={panes.length > 1}>
            {at > 0 && <PaneHandle panes={panes} at={at} />}
        </PaneView>
    ));
}

/**
 * A key per tab shown. A tab keeps its key while it's shown, and one taking
 * another's place takes its key: the view stays mounted (caret, composer), as
 * it does when one tab shows after another.
 */
function useSlots(ids: string[]): Record<string, number> {
    const [slots, setSlots] = useState<Record<string, number>>({});
    const shown = Object.keys(slots);
    if (shown.length === ids.length && ids.every((id) => id in slots)) return slots;

    const next: Record<string, number> = {};
    for (const id of ids) if (id in slots) next[id] = slots[id];
    const free = shown
        .filter((id) => !ids.includes(id))
        .map((id) => slots[id])
        .sort((a, b) => a - b);
    for (const id of ids) {
        if (id in next) continue;
        const taken = Object.values(next);
        next[id] = free.shift() ?? Array.from({ length: ids.length }, (_, n) => n).find((n) => !taken.includes(n))!;
    }
    setSlots(next);
    return next;
}

const NO_SUBAGENT: string[] = [];

/** One pane: its tab's chat under its header. A press or a key in it gives it the focus. */
function PaneView({ pane: { tabId, width }, split, children }: { pane: Pane; split: boolean; children?: React.ReactNode }) {
    const focused = useTabsStore((s) => s.activeId === tabId);
    // The shown tab's place is the chats store's; another's, where it was left.
    const activeChatId = useChatsStore((s) => s.activeChatId);
    const activeSubagent = useChatsStore((s) => s.subagent);
    const tabChatId = useTabsStore((s) => s.tabs.find((t) => t.id === tabId)?.chatId ?? null);
    const tabSubagent = useTabsStore((s) => {
        const trail = s.trails[tabId];
        return trail ? trail.places[trail.at].subagent : NO_SUBAGENT;
    });
    const pane: ChatPane = {
        tabId,
        chatId: focused ? activeChatId : tabChatId,
        subagent: focused ? activeSubagent : tabSubagent,
        focused,
        split
    };
    const { chatId } = pane;
    useEffect(() => (chatId ? watchChat(chatId).release : undefined), [chatId]);

    const focus = () => tabs.focusPane(tabId);
    return (
        <ChatPaneContext value={pane}>
            <section
                aria-label="Chat"
                data-pane={tabId}
                data-focused={focused || undefined}
                onPointerDownCapture={focus}
                onKeyDownCapture={focus}
                // Shares, so the panes follow the column as a panel beside it slides.
                style={{ flex: `${width} 1 0px` }}
                className="@container/pane relative flex min-w-0 flex-col overflow-hidden"
            >
                <ChatHeader />
                <div className="min-h-0 flex-1">
                    <ChatView />
                </div>
                {children}
            </section>
        </ChatPaneContext>
    );
}

/** The line at the left of `panes[at]`, over it so the panes' widths are exact: drag to share the two panes' room out, double-click to even all of them. */
function PaneHandle({ panes, at }: { panes: Pane[]; at: number }) {
    const [dragging, setDragging] = useState(false);
    // Where the press was, and the widths then.
    const start = useRef({ x: 0, widths: [] as number[] });
    const resize = (widths: number[]) =>
        tabs.resizePanes(
            panes.map((p) => p.tabId),
            widths
        );
    const stop = () => setDragging(false);

    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panes"
            onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                start.current = { x: event.clientX, widths: panes.map((p) => p.width) };
                useLayoutStore.getState().touchSplit();
                setDragging(true);
            }}
            onPointerMove={(event) => {
                if (!dragging) return;
                const { x, widths } = start.current;
                const both = widths[at - 1] + widths[at];
                const left = widths[at - 1] + event.clientX - x;
                const fitted = Math.min(Math.max(left, PANE_MIN_WIDTH), both - PANE_MIN_WIDTH);
                resize(widths.with(at - 1, fitted).with(at, both - fitted));
            }}
            onPointerUp={stop}
            onPointerCancel={stop}
            onDoubleClick={() => resize(panes.map(() => 1))}
            className={cn(
                "absolute inset-y-0 left-0 z-30 w-1.5 cursor-col-resize",
                "after:absolute after:inset-y-0 after:left-0 after:w-px after:bg-border after:transition-colors",
                "hover:after:bg-muted/50",
                dragging && "after:bg-muted hover:after:bg-muted"
            )}
        />
    );
}
