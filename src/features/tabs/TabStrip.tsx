import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { CaretDownIcon, NotePencilIcon, PlusIcon, SquareSplitHorizontalIcon, XIcon } from "@phosphor-icons/react";
import { chatTitle, UNTITLED, useAsking, useChatsStore, useWorking } from "@/features/chats";
import type { HarnessId } from "@/proto";
import { HarnessMark } from "@/features/models";
import { ChatCard } from "@/features/sidebar/ChatCard";
import { CARD_DWELL } from "@/features/sidebar/ChatRow";
import { useShortcut } from "@/keybindings";
import { cn } from "@/lib/cn";
import { ContextMenu, IconButton, iconButtonClassName, Menu, Spinner, Tooltip } from "@/ui";
import { usePanes } from "./panes";
import { isLoneNewTab, splitOf, tabs, useCanSplit, useRoomBeside, useTabsStore, type Tab } from "./store";
import { tabClassName, tabCloseClassName, tabPressProps, useRevealActive, useSidewaysWheel, useTabDrag } from "./strip";

/**
 * The open chats as tabs across the top bar, browser-like: a press shows one,
 * dragging reorders, middle-click or × closes, right-click for more. A chat
 * picked elsewhere (the sidebar, a link) shows in the shown tab; a new tab is
 * asked for (`tabs.open`, "+"). Back and forward go across tabs. Tabs
 * side by side carry a mark, and those on screen with the shown one are lit;
 * the shown one joins the inset box below (`tabClassName`). Past
 * its room the strip scrolls (the wheel scrolls it sideways) and a menu after
 * it lists the tabs out of view; then "+" opens the new-chat view and an
 * empty strip still drags the window.
 */
export function TabStrip() {
    const list = useTabsStore((s) => s.tabs);
    const active = useTabsStore((s) => s.activeId);
    const scroller = useRef<HTMLDivElement>(null);
    const lone = isLoneNewTab(list);
    const panes = usePanes();
    const hidden = useHiddenTabs(scroller, list);
    // The "more tabs" button takes room from the strip as it comes and goes.
    const overflowing = hidden.length > 0;

    useShortcut("newTab", tabs.openNew);
    useShortcut("splitChat", tabs.split);
    useShortcut("closeTab", () => {
        if (lone) return false;
        tabs.close(active);
    });
    useShortcut("nextTab", () => tabs.cycle(1));
    useShortcut("previousTab", () => tabs.cycle(-1));
    useShortcut("goToTab1", () => tabs.show(0));
    useShortcut("goToTab2", () => tabs.show(1));
    useShortcut("goToTab3", () => tabs.show(2));
    useShortcut("goToTab4", () => tabs.show(3));
    useShortcut("goToTab5", () => tabs.show(4));
    useShortcut("goToTab6", () => tabs.show(5));
    useShortcut("goToTab7", () => tabs.show(6));
    useShortcut("goToTab8", () => tabs.show(7));
    useShortcut("goToLastTab", () => tabs.show(-1));

    useRevealActive(scroller, `${active}:${list.length}:${overflowing}`);
    useSidewaysWheel(scroller);

    const drag = useTabDrag(scroller, tabs.move);

    return (
        // Down into the bar's 3px over the inset box, for the shown tab to
        // cover the box's edge; only the tabs and buttons take the pointer.
        <div className="pointer-events-none -mb-[3px] flex min-w-0 flex-1 items-center gap-1 self-stretch">
            <div
                ref={scroller}
                role="tablist"
                aria-label="Open chats"
                // Padded so the shown tab's feet aren't cut off at either end.
                className="hide-scrollbar flex h-full min-w-0 items-end gap-1 overflow-x-auto px-2"
            >
                {list.map((tab, index) => (
                    <Fragment key={tab.id}>
                        {index > 0 && (
                            <TabDivider hidden={tab.id === active || list[index - 1].id === active} />
                        )}
                        <TabItem
                            tab={tab}
                            active={tab.id === active}
                            onScreen={panes.some((p) => p.tabId === tab.id)}
                            closable={!lone}
                            onPointerDown={(event) => drag(event, index)}
                        />
                    </Fragment>
                ))}
            </div>
            {overflowing && <OverflowMenu hidden={hidden} />}
            <IconButton
                label="New chat"
                shortcut="newTab"
                onClick={tabs.openNew}
                // Centred on the bar's middle, as the tabs' content is: 37 − 8 − 24 / 2 = 17.
                className="pointer-events-auto mb-2 self-end"
            >
                <PlusIcon className="size-4" />
            </IconButton>
            {/* An empty strip to grab the window by, the bar's height. */}
            <div data-tauri-drag-region className="pointer-events-auto h-[34px] min-w-10 flex-1 self-start" />
        </div>
    );
}

/**
 * A hairline between two tabs, so titles don't run together; gone beside the
 * shown tab or a hovered one (whose fill marks the edge instead). It keeps its
 * room when gone, so tabs don't shift.
 */
function TabDivider({ hidden }: { hidden: boolean }) {
    return (
        <span
            aria-hidden
            className={cn(
                "mb-[13px] h-3.5 w-px shrink-0 bg-border transition-opacity duration-150",
                "[[role=tab]:hover+&]:opacity-0 [&:has(+[role=tab]:hover)]:opacity-0",
                hidden && "opacity-0"
            )}
        />
    );
}

/**
 * The shown tab's feet: where its sides meet the box's top edge, each curves
 * out into it (Chrome's tab shape), so tab and box read as one outline rather
 * than a box set on a line. Each is a 9px square past the tab's side, over
 * its outline's last column and the box's edge: the tab's colour below the
 * curve, the bar's above it, the curve drawn by a rounded corner's border.
 */
function TabFeet() {
    const foot = "pointer-events-none absolute bottom-0.5 size-[9px] bg-bg";
    const corner = "absolute inset-0 border-b border-border bg-surface";
    return (
        <>
            <span aria-hidden className={cn(foot, "-left-2")}>
                <span className={cn(corner, "rounded-br-[8px] border-r")} />
            </span>
            <span aria-hidden className={cn(foot, "-right-2")}>
                <span className={cn(corner, "rounded-bl-[8px] border-l")} />
            </span>
        </>
    );
}

/** The tabs not wholly in the strip's view, in strip order. */
function useHiddenTabs(scroller: RefObject<HTMLDivElement | null>, list: Tab[]): Tab[] {
    const [hidden, setHidden] = useState<Tab[]>([]);
    useEffect(() => {
        const root = scroller.current;
        if (!root) return;
        const out = new Set<string>();
        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    const key = (entry.target as HTMLElement).dataset.tabKey ?? "";
                    if (entry.intersectionRatio < 0.99) out.add(key);
                    else out.delete(key);
                }
                setHidden(list.filter((t) => out.has(t.id)));
            },
            { root, threshold: [0, 0.99] }
        );
        for (const el of Array.from(root.querySelectorAll("[data-tab-key]"))) observer.observe(el);
        return () => observer.disconnect();
    }, [scroller, list]);
    return hidden;
}

/** "⌄ n": the tabs scrolled out of view; picking one shows it (and scrolls it in). */
function OverflowMenu({ hidden }: { hidden: Tab[] }) {
    return (
        <Menu>
            <Tooltip>
                <Tooltip.Trigger
                    render={
                        <Menu.Trigger
                            aria-label={`${hidden.length} more tabs`}
                            className={cn(iconButtonClassName, "pointer-events-auto mb-2 w-auto gap-0.5 self-end px-1 text-[11px] tabular-nums")}
                        />
                    }
                >
                    <CaretDownIcon className="size-3" weight="bold" />
                    {hidden.length}
                </Tooltip.Trigger>
                <Tooltip.Content side="bottom">More tabs</Tooltip.Content>
            </Tooltip>
            <Menu.Content align="end" sideOffset={6} className="max-h-96 w-64 min-w-0 overflow-y-auto">
                {hidden.map((tab) => (
                    <OverflowItem key={tab.id} tab={tab} />
                ))}
            </Menu.Content>
        </Menu>
    );
}

/** A tab's chat (none for the new-chat view), its title, and whether it works or waits on the user. */
function useTabChat(tab: Tab) {
    const chat = useChatsStore((s) => (tab.chatId ? s.chats.find((c) => c.id === tab.chatId) : undefined));
    const working = useWorking(tab.chatId);
    const asking = useAsking(tab.chatId);
    const title = chat ? chatTitle(chat) : UNTITLED;
    return { chat, title, working, asking };
}

function OverflowItem({ tab }: { tab: Tab }) {
    const { chat, title, working, asking } = useTabChat(tab);
    return (
        <Menu.Item onClick={() => tabs.select(tab.id)}>
            <TabMark tab={tab} harness={chat?.config.harness} working={working} asking={asking} />
            <TabTitle title={title} asking={asking} />
        </Menu.Item>
    );
}

/**
 * A tab's title, lit while its chat waits on the user. It keeps the room it
 * takes in medium weight (a hidden copy in the same cell), so a tab doesn't
 * widen when shown.
 */
function TabTitle({ title, asking }: { title: string; asking: boolean }) {
    return (
        <span className="grid min-w-0 flex-1 grid-cols-1">
            <span className={cn("col-start-1 row-start-1 truncate", asking && "text-text")}>{title}</span>
            <span aria-hidden className="invisible col-start-1 row-start-1 truncate font-medium">
                {title}
            </span>
        </span>
    );
}

/** A tab's mark: a dot while it waits on the user, a spinner while it works, the new-chat pencil, or the provider's mark. */
function TabMark({
    tab,
    harness,
    working,
    asking
}: {
    tab: Tab;
    harness: HarnessId | undefined;
    working: boolean;
    asking: boolean;
}) {
    return (
        <span className="flex size-3.5 shrink-0 items-center justify-center">
            {asking ? (
                <span role="img" aria-label="Needs your answer" className="size-1.5 animate-pulse rounded-full bg-warning" />
            ) : working ? (
                <Spinner size="xs" role="img" label="Working" />
            ) : tab.chatId === null ? (
                <NotePencilIcon className="size-3.5" />
            ) : (
                <HarnessMark harness={harness} className="size-3" />
            )}
        </span>
    );
}

function TabItem({
    tab,
    active,
    onScreen,
    closable,
    onPointerDown
}: {
    tab: Tab;
    active: boolean;
    /** Shown, or beside the shown one. */
    onScreen: boolean;
    closable: boolean;
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
    const { chat, title, working, asking } = useTabChat(tab);
    const [menuOpen, setMenuOpen] = useState(false);
    const split = useTabsStore((s) => !!splitOf(s.splits, tab.id));

    return (
        <Tooltip disabled={!chat || menuOpen} disableHoverablePopup>
            <ContextMenu onOpenChange={setMenuOpen}>
                <ContextMenu.Trigger
                    render={<Tooltip.Trigger delay={CARD_DWELL} closeOnClick render={<div />} />}
                    role="tab"
                    aria-selected={active}
                    data-tab-active={active || undefined}
                    data-tab-key={tab.id}
                    tabIndex={active ? 0 : -1}
                    {...tabPressProps({
                        select: () => tabs.select(tab.id),
                        close: closable ? () => tabs.close(tab.id) : undefined,
                        onPointerDown
                    })}
                    className={cn(
                        tabClassName(active),
                        // As wide as its title, up to a cap; past the strip's room, down to a
                        // floor. The same whether shown or not, so showing one moves nothing
                        // (its feet fit in the gap and divider beside it).
                        "max-w-[200px] min-w-24 gap-2",
                        onScreen && !active && "text-text"
                    )}
                >
                    {active && <TabFeet />}
                    <TabMark tab={tab} harness={chat?.config.harness} working={working} asking={asking} />
                    <TabTitle title={title} asking={asking} />
                    {split && (
                        <SquareSplitHorizontalIcon
                            role="img"
                            aria-label="Side by side"
                            className="size-3 shrink-0 text-muted/75"
                        />
                    )}
                    {closable && (
                        <button
                            type="button"
                            data-tab-close
                            aria-label={`Close ${title}`}
                            tabIndex={-1}
                            onClick={() => tabs.close(tab.id)}
                            className={tabCloseClassName(active)}
                        >
                            <XIcon className="size-3" />
                        </button>
                    )}
                </ContextMenu.Trigger>
                <ContextMenu.Content className="w-44 min-w-0">
                    <TabMenuItems tab={tab} closable={closable} />
                </ContextMenu.Content>
            </ContextMenu>
            {chat && (
                <Tooltip.Content
                    side="bottom"
                    sideOffset={8}
                    collisionPadding={12}
                    className="w-[284px] max-w-none p-3 font-normal"
                >
                    <ChatCard chat={chat} title={title} working={working} asking={asking} />
                </Tooltip.Content>
            )}
        </Tooltip>
    );
}

function TabMenuItems({ tab, closable }: { tab: Tab; closable: boolean }) {
    const list = useTabsStore((s) => s.tabs);
    const last = list.at(-1)?.id === tab.id;
    const split = useTabsStore((s) => splitOf(s.splits, tab.id));
    const active = useTabsStore((s) => s.activeId);
    const canSplit = useCanSplit(active);
    const room = useRoomBeside();
    return (
        <>
            {split?.ids.includes(active) ? (
                <Menu.Item onClick={() => tabs.unsplit(tab.id)}>Close pane</Menu.Item>
            ) : tab.id === active ? (
                <Menu.Item disabled={!canSplit} onClick={tabs.split}>
                    Split
                </Menu.Item>
            ) : (
                <Menu.Item disabled={!room} onClick={() => tabs.moveBeside(tab.id)}>
                    Open beside
                </Menu.Item>
            )}
            <Menu.Separator />
            <Menu.Item disabled={!closable} onClick={() => tabs.close(tab.id)}>
                Close
            </Menu.Item>
            <Menu.Item disabled={list.length < 2} onClick={() => tabs.closeOthers(tab.id)}>
                Close others
            </Menu.Item>
            <Menu.Item disabled={last} onClick={() => tabs.closeToRight(tab.id)}>
                Close to the right
            </Menu.Item>
        </>
    );
}
