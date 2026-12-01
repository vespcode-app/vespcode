import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { chats, useChatsStore } from "@/features/chats/store";
import { composer, useComposerStore } from "@/features/composer/store";
import { useLayoutStore } from "@/layout/store";

/** A top bar tab and the chat it shows; null for the new-chat view. */
export type Tab = { id: string; chatId: string | null };

/** A place a tab showed: a chat (null: the new-chat view) and its subagent thread. */
type Place = { chatId: string | null; subagent: string[] };

/** A place and the tab that showed it. */
type Visit = Place & { tabId: string };

/** The places shown, in whichever tab, for back and forward; `at` is the last one gone to (-1: none yet). */
type History = { places: Visit[]; at: number };

/** Tabs shown side by side whenever one of them is: their ids left to right, and each one's share of the width. */
export type Split = { ids: string[]; sizes: number[] };

type TabsState = {
    /** In strip order; never empty. */
    tabs: Tab[];
    /**
     * The shown tab; of several side by side, the one with the focus. What it
     * shows is the chats store's `activeChatId` and `subagent`.
     */
    activeId: string;
    /** Each with two tabs or more; a tab is in one at most. */
    splits: Split[];
    /** The subagent thread each tab shows, by tab id; none for the chat itself. Gone on restart. */
    subagents: Record<string, string[]>;
    /** Gone on restart. */
    history: History;
};

/** The most places kept; the oldest go first. */
const LIMIT = 100;

/** The most tabs side by side. */
export const MAX_PANES = 4;

const newTab = (chatId: string | null): Tab => ({ id: crypto.randomUUID(), chatId });

export const useTabsStore = create<TabsState>()(
    persist((): TabsState => ({ tabs: [], activeId: "", splits: [], subagents: {}, history: { places: [], at: -1 } }), {
        name: "vespcode.tabs",
        storage: createJSONStorage(() => localStorage),
        version: 1,
        // Before 1 a tab was its chat id alone, and the shown one wasn't kept.
        migrate: (stored) => {
            const old = (stored as { tabs?: unknown } | null)?.tabs;
            const ids = Array.isArray(old) ? old.filter((t) => t === null || typeof t === "string") : [];
            return { tabs: ids.map(newTab), activeId: "" };
        },
        partialize: (s) => ({ tabs: s.tabs, activeId: s.activeId, splits: s.splits })
    })
);

const state = () => useTabsStore.getState();

const samePlace = (a: Place, b: Place) =>
    a.chatId === b.chatId &&
    a.subagent.length === b.subagent.length &&
    a.subagent.every((id, i) => id === b.subagent[i]);

/** What the tab shows. */
const placeOf = (s: TabsState, tab: Tab): Visit => ({
    tabId: tab.id,
    chatId: tab.chatId,
    subagent: s.subagents[tab.id] ?? []
});

/** What the shown tab shows. */
const shownPlace = (s: TabsState): Visit | undefined => {
    const tab = s.tabs.find((t) => t.id === s.activeId);
    return tab && placeOf(s, tab);
};

/** The history with `visit` gone to. */
function wentTo(history: History, visit: Visit): History {
    const here = history.places[history.at];
    if (here && samePlace(here, visit)) return history;
    const places = [...history.places.slice(0, history.at + 1), visit].slice(-LIMIT);
    return { places, at: places.length - 1 };
}

/** The history up to what's shown: focusing a pane alone isn't kept, until something goes on from there. */
function upToShown(s: TabsState): History {
    const shown = shownPlace(s);
    return shown ? wentTo(s.history, shown) : s.history;
}

/** The history with only the visits `keep` picks. */
function trimHistory(history: History, keep: (visit: Visit) => boolean): History {
    if (history.places.every(keep)) return history;
    const at = history.places.slice(0, history.at + 1).filter(keep).length - 1;
    return { places: history.places.filter(keep), at };
}

/** The split the tab is in, if any. */
export const splitOf = (splits: Split[], id: string) => splits.find((x) => x.ids.includes(id));

/** The tabs side by side with tab `id`, left to right; itself among them, or alone. */
const groupOf = (s: Pick<TabsState, "splits">, id: string) => splitOf(s.splits, id)?.ids ?? [id];

/** `splits` with only the tabs `keep` picks; one left with a single tab is no split. */
function trimSplits(splits: Split[], keep: (id: string) => boolean): Split[] {
    if (splits.every((x) => x.ids.length > 1 && x.ids.every(keep))) return splits;
    return splits
        .map((x) => ({ ids: x.ids.filter(keep), sizes: x.sizes.filter((_, i) => keep(x.ids[i])) }))
        .filter((x) => x.ids.length > 1);
}

/** The tab beside tab `id` in its split: its right neighbour, else its left. */
function besideTab(s: TabsState, id: string, among: Tab[]): Tab | undefined {
    const ids = groupOf(s, id);
    const at = ids.indexOf(id);
    const order = [...ids.slice(at + 1), ...ids.slice(0, at).reverse()];
    return order.map((x) => among.find((t) => t.id === x)).find((t) => t !== undefined);
}

/** Sets the tabs and the shown one; what closed tabs showed leaves the history, and they their split. */
function put(
    tabs: Tab[],
    activeId: string,
    changes: Partial<Pick<TabsState, "splits" | "subagents" | "history">> = {}
) {
    const { splits, subagents, history } = { ...state(), ...changes };
    const ids = new Set(tabs.map((t) => t.id));
    useTabsStore.setState({
        tabs,
        activeId,
        subagents: Object.fromEntries(Object.entries(subagents).filter(([id]) => ids.has(id))),
        history: trimHistory(history, (visit) => ids.has(visit.tabId)),
        splits: trimSplits(splits, (id) => ids.has(id))
    });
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

/**
 * Shows the tab: it becomes the shown one, and the main pane goes where it
 * was. The caret goes to its composer, which may have been on screen already.
 */
function activate(tabs: Tab[], tab: Tab, splits = state().splits) {
    const s = state();
    const visit = placeOf(s, tab);
    put(tabs, tab.id, { splits, history: wentTo(upToShown(s), visit) });
    showPlace(visit);
    composer.focus();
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
    if (place.chatId !== active.chatId) {
        const group = groupOf(s, active.id);
        const matching = s.tabs.filter((t) => t.chatId === place.chatId);
        // One on screen already, first.
        const open = matching.find((t) => group.includes(t.id)) ?? matching[0];
        if (open) {
            tab = open;
        } else if (place.chatId === null) {
            tab = newTab(null);
            tabs = insertAfter(s.tabs, active.id, tab);
        } else {
            tab = { ...active, chatId: place.chatId };
            tabs = s.tabs.map((t) => (t.id === active.id ? tab : t));
        }
    }
    put(tabs, tab.id, {
        subagents: { ...s.subagents, [tab.id]: place.subagent },
        history: wentTo(upToShown(s), { ...place, tabId: tab.id })
    });
    if (tab.id !== active.id) composer.focus();
}

// The layout keeps room for the tabs side by side.
useTabsStore.subscribe((s) => useLayoutStore.getState().setPanes(groupOf(s, s.activeId).length));

// The shown chat has a tab, the shown one, from the first frame.
{
    const s = state();
    const shown = useChatsStore.getState().activeChatId;
    if (s.tabs.find((t) => t.id === s.activeId)?.chatId !== shown) {
        const tab = s.tabs.find((t) => t.chatId === shown) ?? newTab(shown);
        put(s.tabs.includes(tab) ? s.tabs : [...s.tabs, tab], tab.id);
    } else {
        // As saved; its subscribers hear of it.
        put(s.tabs, s.activeId);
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
                // The shown chat was deleted: the tab beside it, or its neighbour in the strip, shows instead.
                const at = s.tabs.findIndex((t) => t.id === s.activeId);
                const next =
                    besideTab(s, s.activeId, kept) ??
                    s.tabs.slice(at + 1).find((t) => kept.includes(t)) ??
                    s.tabs.slice(0, Math.max(at, 0)).findLast((t) => kept.includes(t)) ??
                    newTab(null);
                put(kept.length > 0 ? kept : [next], next.id, { history: wentTo(s.history, placeOf(s, next)) });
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

const knownIn =
    (loaded: boolean, list: { id: string }[]): Known =>
    (chatId) =>
        chatId === null || !loaded || list.some((c) => c.id === chatId);

/** The history once moved to the nearest place `step` (±1) away that can be shown and isn't the shown one, if any. */
function moved(s: TabsState, known: Known, step: 1 | -1): History | null {
    const shown = shownPlace(s);
    const { places, at } = step < 0 ? upToShown(s) : s.history;
    for (let i = at + step; shown && i >= 0 && i < places.length; i += step) {
        if (known(places[i].chatId) && !samePlace(places[i], shown)) return { places, at: i };
    }
    return null;
}

/**
 * Moves through the history: to the tab that has the place, else the one that
 * showed it goes back to it. False when there's nowhere to go.
 */
function go(step: 1 | -1): boolean {
    const s = state();
    const pane = useChatsStore.getState();
    const history = moved(s, knownIn(pane.loaded, pane.chats), step);
    if (!history) return false;
    const place = history.places[history.at];
    const showing = s.tabs.filter((t) => t.chatId === place.chatId);
    const tab =
        showing.find((t) => t.id === place.tabId) ?? showing[0] ?? s.tabs.find((t) => t.id === place.tabId);
    if (!tab) return false;
    put(
        s.tabs.map((t) => (t.id === tab.id ? { ...t, chatId: place.chatId } : t)),
        tab.id,
        { subagents: { ...s.subagents, [tab.id]: place.subagent }, history }
    );
    showPlace(place);
    if (tab.id !== s.activeId) composer.focus();
    return true;
}

/** Puts the tab beside the shown one, at its right, and shows it. False when there's no room for another. */
function putBeside(tab: Tab): boolean {
    const s = state();
    const anchor = s.tabs.find((t) => t.id === s.activeId);
    if (!anchor || anchor.id === tab.id) return false;
    const split = splitOf(s.splits, anchor.id) ?? { ids: [anchor.id], sizes: [1] };
    const layout = useLayoutStore.getState();
    if (split.ids.includes(tab.id)) {
        layout.touchSplit();
        activate(s.tabs, tab);
        return true;
    }
    if (split.ids.length >= MAX_PANES) return false;
    const at = split.ids.indexOf(anchor.id) + 1;
    const share = split.sizes.reduce((sum, x) => sum + x, 0) / split.sizes.length;
    const joined = { ids: split.ids.toSpliced(at, 0, tab.id), sizes: split.sizes.toSpliced(at, 0, share) };
    const others = trimSplits(
        s.splits.filter((x) => x !== split),
        (id) => id !== tab.id
    );
    // Next to each other in the strip too.
    const rest = s.tabs.filter((t) => t.id !== tab.id);
    layout.touchSplit();
    activate(insertAfter(rest, anchor.id, tab), tab, [...others, joined]);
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
     * chat's and shows, even if another tab was shown meanwhile (one beside
     * it keeps the focus). With that tab closed, the chat gets one of its own.
     * Going back leads to the chat, not to the view it was made from.
     */
    started: (chatId: string) => {
        const s = state();
        const blanks = s.tabs.filter((t) => t.chatId === null);
        const group = groupOf(s, s.activeId);
        const blank =
            blanks.find((t) => t.id === s.activeId) ?? blanks.find((t) => group.includes(t.id)) ?? blanks[0];
        if (!blank) return tabs.open(chatId);
        const tab = { ...blank, chatId };
        const list = s.tabs.map((t) => (t.id === tab.id ? tab : t));
        const places = s.history.places.map((x) =>
            x.tabId === tab.id && x.chatId === null ? { ...x, chatId } : x
        );
        put(list, s.activeId, { history: { places, at: s.history.at } });
        if (tab.id === s.activeId) showPlace({ chatId, subagent: [] });
        else if (!group.includes(tab.id)) activate(list, tab);
    },
    /** Shows the chat beside the shown one: its tab moves there, or it gets one. False when it can't. */
    openBeside: (chatId: string) => putBeside(state().tabs.find((t) => t.chatId === chatId) ?? newTab(chatId)),
    /** Shows the tab beside the shown one. False when it can't. */
    moveBeside: (id: string) => {
        const tab = state().tabs.find((t) => t.id === id);
        return !!tab && putBeside(tab);
    },
    /**
     * Splits the main column: the new-chat view opens beside the shown chat,
     * in its folder; beside the new-chat view, the next tab over does. False
     * when there's nothing to open or no room.
     */
    split: () => {
        const s = state();
        const at = s.tabs.findIndex((t) => t.id === s.activeId);
        const active = s.tabs[at];
        const group = groupOf(s, s.activeId);
        if (!active || group.length >= MAX_PANES) return false;
        if (active.chatId === null) {
            const free = (t: Tab) => !group.includes(t.id);
            const next = s.tabs.slice(at + 1).find(free) ?? s.tabs.slice(0, at).findLast(free);
            return !!next && putBeside(next);
        }
        const blank = s.tabs.find((t) => t.chatId === null);
        if (!blank) {
            const pane = useChatsStore.getState();
            useComposerStore.getState().parkNewDraft(pane.newChatCwd);
            const cwd = pane.chats.find((c) => c.id === active.chatId)?.cwd;
            if (cwd) pane.setNewChatCwd(cwd);
        }
        return putBeside(blank ?? newTab(null));
    },
    /** Takes the tab out of its split; it stays in the strip. The tab beside it shows if it was the shown one. */
    unsplit: (id: string) => {
        const s = state();
        const beside = besideTab(s, id, s.tabs);
        if (!beside) return;
        const splits = trimSplits(s.splits, (x) => x !== id);
        if (id === s.activeId) activate(s.tabs, beside, splits);
        else put(s.tabs, s.activeId, { splits });
    },
    /** Gives the focus to a tab side by side with the shown one; the caret stays where it is. */
    focusPane: (id: string) => {
        const s = state();
        const tab = s.tabs.find((t) => t.id === id);
        if (!tab || id === s.activeId) return;
        put(s.tabs, id);
        showPlace(placeOf(state(), tab));
    },
    /** Sets how the widths of some of a split's tabs (`ids`) compare; together they keep the share they had. */
    resizePanes: (ids: string[], widths: number[]) => {
        const s = state();
        const split = ids.length > 1 ? splitOf(s.splits, ids[0]) : undefined;
        if (!split) return;
        const total = widths.reduce((sum, x) => sum + x, 0);
        const held = split.sizes.reduce((sum, x, i) => (ids.includes(split.ids[i]) ? sum + x : sum), 0);
        const sizes = split.sizes.map((x, i) => {
            const at = ids.indexOf(split.ids[i]);
            return at < 0 ? x : (widths[at] / total) * held;
        });
        useTabsStore.setState({ splits: s.splits.map((x) => (x === split ? { ...x, sizes } : x)) });
    },
    /** Shows the tab with this id. */
    select: (id: string) => {
        const s = state();
        const tab = s.tabs.find((t) => t.id === id);
        if (tab && id !== s.activeId) activate(s.tabs, tab);
    },
    /** Closes a tab; closing the shown one shows the tab beside it, else its right neighbour, else its left. */
    close: (id: string) => {
        const s = state();
        const at = s.tabs.findIndex((t) => t.id === id);
        if (at < 0) return;
        const rest = s.tabs.filter((t) => t.id !== id);
        if (rest.length === 0) rest.push(newTab(null));
        if (id === s.activeId) activate(rest, besideTab(s, id, rest) ?? rest[Math.min(at, rest.length - 1)]);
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
    /** Shows the previous place, in its tab; false when there's none. */
    back: () => go(-1),
    /** Shows the next place, in its tab; false when there's none. */
    forward: () => go(1)
};

/** Whether another tab can go beside the shown one. */
export const useRoomBeside = () => useTabsStore((s) => groupOf(s, s.activeId).length < MAX_PANES);

/** Whether another can go beside tab `id`, and there's one to put there. */
export const useCanSplit = (id: string) =>
    useTabsStore((s) => {
        const group = groupOf(s, id);
        if (group.length >= MAX_PANES) return false;
        // Beside a chat, a new one; beside the new-chat view, another tab.
        return s.tabs.some((t) => (t.id === id ? t.chatId !== null : !group.includes(t.id)));
    });

/** Whether `tabs.back` / `tabs.forward` would move now. */
export function useCanGo(step: 1 | -1): boolean {
    const s = useTabsStore();
    const loaded = useChatsStore((x) => x.loaded);
    const list = useChatsStore((x) => x.chats);
    return moved(s, knownIn(loaded, list), step) !== null;
}

/** Whether the only tab is the new-chat view: nothing to close. */
export const isLoneNewTab = (tabs: Tab[]) => tabs.length === 1 && tabs[0].chatId === null;
