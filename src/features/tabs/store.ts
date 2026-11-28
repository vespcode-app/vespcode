import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { chats, useChatsStore } from "@/features/chats/store";

/** A top bar tab and the chat it shows; null for the new-chat view. */
export type Tab = { id: string; chatId: string | null };

/** A place a tab showed: a chat (null: the new-chat view) and its subagent thread. */
type Place = { chatId: string | null; subagent: string[] };

/** The places a tab showed, for its back and forward; `at` is the shown one. */
type Trail = { places: Place[]; at: number };

type TabsState = {
    /** In strip order; never empty. */
    tabs: Tab[];
    /** The shown tab. What it shows is the chats store's `activeChatId` and `subagent`. */
    activeId: string;
    /** Each tab's history, by tab id, once it has gone somewhere. Gone on restart. */
    trails: Record<string, Trail>;
};

/** The most places a tab keeps; the oldest go first. */
const LIMIT = 100;

const newTab = (chatId: string | null): Tab => ({ id: crypto.randomUUID(), chatId });

export const useTabsStore = create<TabsState>()(
    persist(() => ({ tabs: [] as Tab[], activeId: "", trails: {} as Record<string, Trail> }), {
        name: "vespcode.tabs",
        storage: createJSONStorage(() => localStorage),
        version: 1,
        // Before 1 a tab was its chat id alone, and the shown one wasn't kept.
        migrate: (stored) => {
            const old = (stored as { tabs?: unknown } | null)?.tabs;
            const ids = Array.isArray(old) ? old.filter((t) => t === null || typeof t === "string") : [];
            return { tabs: ids.map(newTab), activeId: "" };
        },
        partialize: (s) => ({ tabs: s.tabs, activeId: s.activeId })
    })
);

const state = () => useTabsStore.getState();

const samePlace = (a: Place, b: Place) =>
    a.chatId === b.chatId &&
    a.subagent.length === b.subagent.length &&
    a.subagent.every((id, i) => id === b.subagent[i]);

/** The tab's history; one that hasn't gone anywhere has just its chat. */
const trailOf = (s: TabsState, tab: Tab): Trail =>
    s.trails[tab.id] ?? { places: [{ chatId: tab.chatId, subagent: [] }], at: 0 };

const placeOf = (s: TabsState, tab: Tab): Place => {
    const trail = trailOf(s, tab);
    return trail.places[trail.at];
};

/** Sets the tabs and the shown one; closed tabs' histories go with them. */
function put(tabs: Tab[], activeId: string, trails = state().trails) {
    const kept = Object.fromEntries(tabs.flatMap((t) => (trails[t.id] ? [[t.id, trails[t.id]]] : [])));
    useTabsStore.setState({ tabs, activeId, trails: kept });
}

/** `tabs` with `tab` just after the one with id `after`. */
function insertAfter(tabs: Tab[], after: string, tab: Tab): Tab[] {
    const next = [...tabs];
    next.splice(tabs.findIndex((t) => t.id === after) + 1, 0, tab);
    return next;
}

// Set while a tab's place is put in the main pane, so it isn't taken for a navigation.
let applying = false;

function showPlace(place: Place) {
    applying = true;
    try {
        const pane = useChatsStore.getState();
        pane.select(place.chatId);
        pane.openSubagentPath(place.subagent);
    } finally {
        applying = false;
    }
}

/** Shows the tab: it becomes the shown one, and the main pane goes where it was. */
function activate(tabs: Tab[], tab: Tab) {
    put(tabs, tab.id);
    showPlace(placeOf(state(), tab));
}

/**
 * The main pane went to `place`, as a link followed in a browser: the shown
 * tab goes there. Unless a tab already shows that chat, which is shown
 * instead; and the new-chat view opens in a tab of its own.
 */
function navigate(place: Place) {
    const s = state();
    const active = s.tabs.find((t) => t.id === s.activeId);
    if (!active) return;
    let tab = active;
    let tabs = s.tabs;
    let trail = trailOf(s, active);
    if (place.chatId !== active.chatId) {
        const open = s.tabs.find((t) => t.chatId === place.chatId);
        if (open) {
            tab = open;
            trail = trailOf(s, open);
        } else if (place.chatId === null) {
            tab = newTab(null);
            tabs = insertAfter(s.tabs, active.id, tab);
            trail = trailOf(s, tab);
        } else {
            tab = { ...active, chatId: place.chatId };
            tabs = s.tabs.map((t) => (t.id === active.id ? tab : t));
        }
    }
    if (!samePlace(trail.places[trail.at], place)) {
        const places = [...trail.places.slice(0, trail.at + 1), place].slice(-LIMIT);
        trail = { places, at: places.length - 1 };
    }
    put(tabs, tab.id, { ...s.trails, [tab.id]: trail });
}

// The shown chat has a tab, the shown one, from the first frame.
{
    const s = state();
    const shown = useChatsStore.getState().activeChatId;
    if (s.tabs.find((t) => t.id === s.activeId)?.chatId !== shown) {
        const tab = s.tabs.find((t) => t.chatId === shown) ?? newTab(shown);
        put(s.tabs.includes(tab) ? s.tabs : [...s.tabs, tab], tab.id);
    }
}

useChatsStore.subscribe((pane, before) => {
    if (pane.loaded && pane.chats !== before.chats) {
        const s = state();
        const ids = new Set(pane.chats.map((c) => c.id));
        const kept = s.tabs.filter((t) => t.chatId === null || ids.has(t.chatId));
        if (kept.length < s.tabs.length) {
            if (kept.some((t) => t.id === s.activeId)) {
                put(kept, s.activeId);
            } else {
                // The shown chat was deleted: its tab's neighbour shows instead.
                const at = s.tabs.findIndex((t) => t.id === s.activeId);
                const next =
                    s.tabs.slice(at + 1).find((t) => kept.includes(t)) ??
                    s.tabs.slice(0, Math.max(at, 0)).findLast((t) => kept.includes(t)) ??
                    newTab(null);
                put(kept.length > 0 ? kept : [next], next.id);
                // After this change has reached every listener.
                queueMicrotask(() => {
                    const now = state();
                    const tab = now.tabs.find((t) => t.id === now.activeId);
                    if (tab) showPlace(placeOf(now, tab));
                });
                return;
            }
        }
    }
    if (applying) return;
    if (pane.activeChatId !== before.activeChatId || pane.subagent !== before.subagent) {
        navigate({ chatId: pane.activeChatId, subagent: pane.subagent });
    }
});

/** Whether the chat (or the new-chat view) can be shown: a deleted chat can't. */
type Known = (chatId: string | null) => boolean;

const known = (): Known => {
    const { loaded, chats } = useChatsStore.getState();
    return (chatId) => chatId === null || !loaded || chats.some((c) => c.id === chatId);
};

/** The nearest place `step` (±1) away in the tab's history that can be shown and isn't the shown one, if any. */
function target(trail: Trail, known: Known, step: 1 | -1) {
    const here = trail.places[trail.at];
    for (let i = trail.at + step; i >= 0 && i < trail.places.length; i += step) {
        const place = trail.places[i];
        if (known(place.chatId) && !samePlace(place, here)) return i;
    }
    return null;
}

/** Moves the shown tab through its own history. False when there's nowhere to go. */
function go(step: 1 | -1): boolean {
    const s = state();
    const tab = s.tabs.find((t) => t.id === s.activeId);
    const trail = tab && s.trails[tab.id];
    if (!trail) return false;
    const index = target(trail, known(), step);
    if (index === null) return false;
    const place = trail.places[index];
    put(
        s.tabs.map((t) => (t.id === tab.id ? { ...t, chatId: place.chatId } : t)),
        tab.id,
        { ...s.trails, [tab.id]: { places: trail.places, at: index } }
    );
    showPlace(place);
    return true;
}

/**
 * Tab actions, outside React too. Showing a chat with `chats.select` goes
 * there in the shown tab; these open, show, close and move the tabs themselves.
 */
export const tabs = {
    /** Opens the new-chat view: its tab if there is one, else a new one. */
    openNew: () => chats.startNew(),
    /**
     * Opens the chat in a tab of its own, after the shown one, and shows it;
     * with `background` the shown tab stays. A chat that has a tab keeps it.
     */
    open: (chatId: string, background = false) => {
        const s = state();
        const open = s.tabs.find((t) => t.chatId === chatId);
        const tab = open ?? newTab(chatId);
        const list = open ? s.tabs : insertAfter(s.tabs, s.activeId, tab);
        if (background) put(list, s.activeId);
        else if (tab.id !== s.activeId) activate(list, tab);
    },
    /**
     * A chat was made from the new-chat view: that view's tab becomes the
     * chat's and shows, even if another tab was shown meanwhile. With that
     * tab closed, the chat gets one of its own.
     */
    started: (chatId: string) => {
        const s = state();
        const blank = s.tabs.find((t) => t.chatId === null);
        if (!blank) return tabs.open(chatId);
        if (blank.id !== s.activeId) activate(s.tabs, blank);
        chats.select(chatId);
    },
    /** Shows the tab with this id. */
    select: (id: string) => {
        const s = state();
        const tab = s.tabs.find((t) => t.id === id);
        if (tab && id !== s.activeId) activate(s.tabs, tab);
    },
    /** Closes a tab; closing the shown one shows its right neighbour, else its left. */
    close: (id: string) => {
        const s = state();
        const at = s.tabs.findIndex((t) => t.id === id);
        if (at < 0) return;
        const rest = s.tabs.filter((t) => t.id !== id);
        if (rest.length === 0) rest.push(newTab(null));
        if (id === s.activeId) activate(rest, rest[Math.min(at, rest.length - 1)]);
        else put(rest, s.activeId);
    },
    closeOthers: (id: string) => {
        const s = state();
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab) return;
        if (id === s.activeId) put([tab], id);
        else activate([tab], tab);
    },
    closeToRight: (id: string) => {
        const s = state();
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab) return;
        const rest = s.tabs.slice(0, s.tabs.indexOf(tab) + 1);
        if (rest.some((t) => t.id === s.activeId)) put(rest, s.activeId);
        else activate(rest, tab);
    },
    /** Moves the tab at `from` to index `to`. */
    move: (from: number, to: number) => {
        const s = state();
        const next = [...s.tabs];
        const [tab] = next.splice(from, 1);
        if (tab === undefined) return;
        next.splice(to, 0, tab);
        put(next, s.activeId);
    },
    /** Shows the tab at `index` (-1: the last). False when there's none. */
    show: (index: number) => {
        const tab = index < 0 ? state().tabs.at(index) : state().tabs[index];
        if (tab === undefined) return false;
        tabs.select(tab.id);
    },
    /** Shows the next (1) or previous (-1) tab, wrapping around. False with one tab. */
    cycle: (step: 1 | -1) => {
        const s = state();
        if (s.tabs.length < 2) return false;
        const at = s.tabs.findIndex((t) => t.id === s.activeId);
        tabs.select(s.tabs[(at + step + s.tabs.length) % s.tabs.length].id);
    },
    /** Shows the shown tab's previous place; false when there's none. */
    back: () => go(-1),
    /** Shows the shown tab's next place; false when there's none. */
    forward: () => go(1)
};

/** Whether `tabs.back` / `tabs.forward` would move now. */
export function useCanGo(step: 1 | -1): boolean {
    const trail = useTabsStore((s) => s.trails[s.activeId]);
    const loaded = useChatsStore((s) => s.loaded);
    const list = useChatsStore((s) => s.chats);
    if (!trail) return false;
    return target(trail, (chatId) => chatId === null || !loaded || list.some((c) => c.id === chatId), step) !== null;
}

/** Whether the only tab is the new-chat view: nothing to close. */
export const isLoneNewTab = (tabs: Tab[]) => tabs.length === 1 && tabs[0].chatId === null;
