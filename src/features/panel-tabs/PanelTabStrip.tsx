import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
    ArrowsInLineHorizontalIcon,
    ArrowsOutLineHorizontalIcon,
    ClockCounterClockwiseIcon,
    GitCommitIcon,
    GitDiffIcon,
    GlobeIcon,
    PlusIcon,
    TerminalIcon,
    TerminalWindowIcon,
    XIcon
} from "@phosphor-icons/react";
import { BrowserTabIcon } from "@/features/browser";
import { tabCloseClassName, tabPressProps, useRevealActive, useSidewaysWheel, useTabDrag } from "@/features/tabs";
import { useLayoutStore, usePanelLayout } from "@/layout/store";
import { cn } from "@/lib/cn";
import { ContextMenu, FileIcon, IconButton, iconButtonClassName, Menu, Tooltip } from "@/ui";
import { OpenTabChoices } from "./OpenTabChoices";
import { panelTabs, usePanelTabsStore, type PanelTab } from "./store";

/**
 * The tabs panel's head: its tabs, editor-like, each as wide as its title,
 * then + for what can be opened (a terminal, a browser tab, the folder's
 * changes or history); at the far end, the toggle that maximizes the panel
 * over the chat.
 * A press shows one, dragging reorders, middle-click or × closes, right-click
 * for more; past its room the strip scrolls (the wheel scrolls it sideways).
 */
export function PanelTabStrip() {
    const list = usePanelTabsStore((s) => s.tabs);
    const active = usePanelTabsStore((s) => s.activeId);
    const scroller = useRef<HTMLDivElement>(null);
    useRevealActive(scroller, `${active}:${list.length}`);
    useSidewaysWheel(scroller);
    const drag = useTabDrag(scroller, panelTabs.move);

    return (
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/80 px-2">
            <div
                ref={scroller}
                role="tablist"
                aria-label="Open tabs"
                className={cn(
                    "hide-scrollbar flex h-full min-w-0 items-center gap-0.5 overflow-x-auto",
                    list.length === 0 && "hidden"
                )}
            >
                {list.map((tab, index) => (
                    <PanelTabItem
                        key={tab.id}
                        tab={tab}
                        active={tab.id === active}
                        onPointerDown={(event) => drag(event, index)}
                    />
                ))}
            </div>
            <NewTabMenu />
            <span className="min-w-0 flex-1" />
            <MaximizeButton />
        </div>
    );
}

/** +: a menu of the tabs that can be opened. */
function NewTabMenu() {
    return (
        <Menu>
            <Tooltip>
                <Tooltip.Trigger
                    render={<Menu.Trigger aria-label="Open a tab" className={cn(iconButtonClassName, "size-7 shrink-0")} />}
                >
                    <PlusIcon className="size-4" />
                </Tooltip.Trigger>
                <Tooltip.Content side="bottom">Open a tab</Tooltip.Content>
            </Tooltip>
            <Menu.Content sideOffset={6} className="min-w-52 whitespace-nowrap">
                <OpenTabChoices as="menu" />
            </Menu.Content>
        </Menu>
    );
}

function MaximizeButton() {
    const maximized = usePanelLayout().maximized;
    const toggleMaximized = useLayoutStore((s) => s.toggleMaximized);
    const Glyph = maximized ? ArrowsInLineHorizontalIcon : ArrowsOutLineHorizontalIcon;

    return (
        <IconButton
            label={maximized ? "Restore tabs panel" : "Maximize tabs panel"}
            shortcut="maximizeTabsPanel"
            onClick={toggleMaximized}
            aria-pressed={maximized}
            className="size-7 shrink-0"
        >
            <Glyph className="size-4" />
        </IconButton>
    );
}

/**
 * A panel tab: muted, the shown one on `bg-hover`; as wide as its title, up to
 * 200px, never squeezed (the strip scrolls). Its own recipe: the top bar's
 * tabs sit on the chrome.
 */
const panelTabClassName = (active: boolean) =>
    cn(
        "group/tab relative flex h-7 max-w-50 shrink-0 cursor-default items-center gap-1.5 rounded-md pr-1 pl-2",
        "text-[13px] outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-muted/50",
        active
            ? "bg-hover text-text"
            : "text-muted hover:bg-hover/60 hover:text-text data-[popup-open]:bg-hover/60 data-[popup-open]:text-text"
    );

const GLYPHS = {
    browser: GlobeIcon,
    diff: GitDiffIcon,
    terminal: TerminalWindowIcon,
    output: TerminalIcon,
    history: ClockCounterClockwiseIcon,
    commit: GitCommitIcon
} as const;

/** A tab kind's glyph; a file's is its file-type icon, a browser tab's its site's. */
function PanelTabIcon({ tab, className }: { tab: Pick<PanelTab, "id" | "kind" | "title">; className?: string }) {
    if (tab.kind === "file") return <FileIcon name={tab.title} className={cn("size-3.5", className)} />;
    if (tab.kind === "browser") return <BrowserTabIcon id={tab.id} className={className} />;
    const Glyph = GLYPHS[tab.kind];
    return (
        <Glyph
            className={cn(
                "size-3.5 shrink-0 text-muted transition-colors duration-150 group-hover/tab:text-text group-data-[tab-active]/tab:text-text",
                className
            )}
        />
    );
}

function PanelTabItem({
    tab,
    active,
    onPointerDown
}: {
    tab: PanelTab;
    active: boolean;
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}) {
    const [menuOpen, setMenuOpen] = useState(false);

    return (
        <Tooltip disabled={!tab.detail || menuOpen} disableHoverablePopup>
            <ContextMenu onOpenChange={setMenuOpen}>
                <ContextMenu.Trigger
                    render={<Tooltip.Trigger delay={600} closeOnClick render={<div />} />}
                    role="tab"
                    aria-selected={active}
                    data-tab-active={active || undefined}
                    tabIndex={active ? 0 : -1}
                    {...tabPressProps({
                        select: () => panelTabs.select(tab.id),
                        close: () => panelTabs.close(tab.id),
                        onPointerDown
                    })}
                    className={panelTabClassName(active)}
                >
                    <PanelTabIcon tab={tab} />
                    <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                    <CloseButton tab={tab} active={active} />
                </ContextMenu.Trigger>
                <ContextMenu.Content className="w-44 min-w-0">
                    <TabMenuItems tab={tab} />
                </ContextMenu.Content>
            </ContextMenu>
            {tab.detail && (
                <Tooltip.Content side="bottom" sideOffset={6}>
                    {tab.detail}
                </Tooltip.Content>
            )}
        </Tooltip>
    );
}

/** ×, shown on the active or hovered tab; on a dirty one a dot stands in until hovered. */
function CloseButton({ tab, active }: { tab: PanelTab; active: boolean }) {
    return (
        <button
            type="button"
            data-tab-close
            aria-label={`Close ${tab.title}`}
            tabIndex={-1}
            onClick={() => panelTabs.close(tab.id)}
            // On the shown tab's `bg-hover`, the ×'s own hover needs a step more.
            className={cn(tabCloseClassName(active || !!tab.dirty), "relative", active && "hover:bg-border/70")}
        >
            <XIcon className={cn("size-3", tab.dirty && "opacity-0 group-hover/tab:opacity-100")} />
            {tab.dirty && (
                <span
                    aria-hidden
                    className="absolute size-1.5 rounded-full bg-text/80 group-hover/tab:opacity-0"
                />
            )}
        </button>
    );
}

function TabMenuItems({ tab }: { tab: PanelTab }) {
    const list = usePanelTabsStore((s) => s.tabs);
    const last = list.at(-1)?.id === tab.id;
    return (
        <>
            <Menu.Item onClick={() => panelTabs.close(tab.id)}>Close</Menu.Item>
            <Menu.Item disabled={list.length < 2} onClick={() => panelTabs.closeOthers(tab.id)}>
                Close others
            </Menu.Item>
            <Menu.Item disabled={last} onClick={() => panelTabs.closeToRight(tab.id)}>
                Close to the right
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item onClick={panelTabs.closeAll}>Close all</Menu.Item>
        </>
    );
}
