import { useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArchiveIcon, CaretRightIcon, DotsThreeIcon, PlusIcon } from "@phosphor-icons/react";
import { chats, useChatsStore } from "@/features/chats";
import { projects, useProjectName, useProjectNames } from "@/features/projects";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import type { Chat } from "@/proto";
import { ContextMenu, Menu, Skeleton, Tooltip } from "@/ui";
import { CARD_DWELL, ChatRow } from "./ChatRow";
import { DeleteChatDialog } from "./DeleteChatDialog";
import { useProjectDrag } from "./drag";
import { DraftRow } from "./DraftRow";
import { useNewChatDrafts, type NewChatDraft } from "./drafts";
import {
    activeFilter,
    countStatuses,
    present,
    rootsOf,
    useSidebarGroups,
    useStatuses,
    type SidebarGroups,
    type Statuses
} from "./groups";
import { ProjectMenuItems, ProjectRenameField } from "./ProjectMenu";
import { useKeepFocus } from "./rename";
import { ROW_ACTION, rowClassName } from "./rows";
import { STATUS, type LiveStatus } from "./status";
import { ARCHIVED, DRAFTS, isCollapsed, projectKey, useSidebarStore } from "./store";

/** Chats a group lists before "Show more". */
const GROUP_LIMIT = 6;

const NO_CHATS: Chat[] = [];
const NO_DRAFTS: NewChatDraft[] = [];

/** A row's place among the chats agents started (`rootsOf`). */
type Family = {
    /** Under the chat above it. */
    nested: boolean;
    /** How many chats sit under it; none in a narrowed list, which doesn't fold. */
    kids: number;
    /** Whether the user hid those. */
    folded: boolean;
    /** The ones that hides: all but the open chat. */
    tucked: Chat[];
};

type Row = (chat: Chat, family: Family) => ReactNode;

/**
 * Every project's chats, then Archived, as the list's footer. A chat stays in
 * its project whatever it's doing; its row says what that is. New chats'
 * unsent prompts lead their project's list (`DraftRow`); ones with no project
 * sit in Drafts, on top. A search or a status filter (`StatusFilter`) narrows
 * the list, drafts left out. Projects are dragged by their header into the
 * order the user wants (not while the list is narrowed).
 */
export function ChatList() {
    const groups = useSidebarGroups();
    const statuses = useStatuses();
    const loaded = useChatsStore((s) => s.loaded);
    const [deleting, setDeleting] = useState<Chat | null>(null);

    const row: Row = (chat, { nested, kids, folded, tucked }) => (
        <ChatRow
            key={chat.id}
            chat={chat}
            status={statuses.of.get(chat.id) ?? "idle"}
            onDelete={setDeleting}
            nested={nested}
            kids={kids}
            folded={folded}
            tucked={tucked.length}
            tuckedStatuses={present(countStatuses(tucked, statuses.of))}
        />
    );

    const query = useSidebarStore((s) => s.query);
    const filter = useSidebarStore((s) => activeFilter(s.filter, statuses.counts));
    const nameOf = useProjectNames();
    const found = useMemo(
        () => narrow(groups, query, filter, statuses.of, nameOf),
        [groups, query, filter, statuses.of, nameOf]
    );
    // Narrowed, the list shows unfolded, every match listed.
    const narrowed = found !== null;
    const shown = found ?? groups;
    const empty = !shown.projects.length && !shown.archived.length;

    // A draft leads its folder's project; with none listed, it's in Drafts.
    const drafts = useNewChatDrafts();
    const listed = new Set(groups.projects.map((project) => project.path));
    const draftsIn = (path: string) => drafts.filter((draft) => draft.cwd === path);
    const loose = drafts.filter(
        (draft) => (draft.text || draft.files > 0) && !(draft.cwd && listed.has(draft.cwd))
    );

    const paths = groups.projects.map((project) => project.path);
    const list = useRef<HTMLDivElement>(null);
    const [dragged, setDragged] = useState<string | null>(null);
    const press = useProjectDrag(list, paths, projects.reorder, setDragged);

    // Chats not read yet: each known project's rows are placeholders.
    const loading = holdLoading("sidebar") || !loaded;

    if (!narrowed && !loading && empty && !loose.length) {
        return (
            <p className="px-3 py-6 text-center text-[13px] text-muted">
                No chats yet. Pick a folder and send a prompt to start one.
            </p>
        );
    }
    // No project known either: a group's shape.
    if (loading && !groups.projects.length) {
        return (
            <Skeleton.Group label="Loading chats" className="flex flex-col gap-2.5">
                {[80, 104].map((width) => (
                    <div key={width}>
                        <div className="flex h-6.5 items-center gap-1.5 px-2">
                            <Skeleton className="size-3 rounded-sm" />
                            <Skeleton className="h-2.5 rounded-sm" style={{ width }} />
                        </div>
                        <RowsSkeleton />
                    </div>
                ))}
            </Skeleton.Group>
        );
    }

    return (
        // Once a row's card has shown, the next row's follows at once until
        // the pointer rests off the list for a moment.
        <Tooltip.Provider delay={CARD_DWELL} timeout={400}>
            {narrowed && empty ? (
                <p className="px-3 py-6 text-center text-[13px] text-muted">
                    {query.trim() ? `No chats match “${query.trim()}”.` : "No chats."}
                </p>
            ) : (
                // At least the panel's height, so Archived sits at its bottom.
                <div ref={list} className="flex min-h-full flex-col gap-2.5">
                    {!narrowed && loose.length > 0 && (
                        <Group
                            foldKey={DRAFTS}
                            name="Drafts"
                            list={NO_CHATS}
                            count={loose.length}
                            drafts={loose}
                            statuses={statuses.of}
                            row={row}
                        />
                    )}
                    {shown.projects.map((project) => (
                        <ProjectGroup
                            key={project.path}
                            path={project.path}
                            list={project.chats}
                            drafts={narrowed ? NO_DRAFTS : draftsIn(project.path)}
                            statuses={statuses.of}
                            row={row}
                            narrowed={narrowed}
                            loading={loading}
                            dragged={dragged === project.path}
                            onPress={narrowed ? undefined : (event) => press(event, project.path)}
                        />
                    ))}
                    {shown.archived.length > 0 && (
                        <Group
                            foldKey={ARCHIVED}
                            footer={<ArchiveIcon className="size-3.5 shrink-0" />}
                            name="Archived"
                            list={shown.archived}
                            statuses={statuses.of}
                            row={row}
                            forceOpen={narrowed}
                            loading={loading}
                        />
                    )}
                </div>
            )}

            <DeleteChatDialog chat={deleting} onClose={() => setDeleting(null)} />
        </Tooltip.Provider>
    );
}

/**
 * What a search or a status filter leaves (null while neither is on): chats
 * with the filter's status whose title, project or branch has every word of
 * the query; a project whose name has them keeps all its chats. Groups left
 * empty drop out; a status filter leaves Archived out.
 */
function narrow(
    groups: SidebarGroups,
    query: string,
    filter: LiveStatus | null,
    statuses: Statuses["of"],
    nameOf: (path: string) => string
): SidebarGroups | null {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length && !filter) return null;
    const matches = (text: string) => {
        const lower = text.toLowerCase();
        return words.every((word) => lower.includes(word));
    };
    const hasStatus = (chat: Chat) => !filter || statuses.get(chat.id) === filter;
    const chatMatches = (chat: Chat) =>
        matches(`${chat.title ?? ""} ${nameOf(chat.cwd)} ${chat.worktree?.branch ?? ""}`);
    return {
        projects: groups.projects.flatMap((project) => {
            const named = words.length > 0 && matches(nameOf(project.path));
            const list = project.chats.filter((chat) => hasStatus(chat) && (named || chatMatches(chat)));
            // A project found by name shows even with no chats; not under a filter.
            return list.length || (named && !filter) ? [{ ...project, chats: list }] : [];
        }),
        archived: filter ? [] : groups.archived.filter(chatMatches)
    };
}

/**
 * A project's group: its chats under its name (the user's, else the
 * folder's), lifted while the new-chat view is open on it. Its header's "⋯"
 * and a right-click open its menu (`ProjectMenuItems`); Rename edits the
 * name in place.
 */
function ProjectGroup({
    path,
    list,
    drafts,
    statuses,
    row,
    narrowed,
    loading,
    dragged,
    onPress
}: {
    path: string;
    list: Chat[];
    drafts: NewChatDraft[];
    statuses: Statuses["of"];
    row: Row;
    narrowed: boolean;
    loading: boolean;
    dragged: boolean;
    /** A press on the header, which may start a drag. */
    onPress?: (event: PointerEvent<HTMLElement>) => void;
}) {
    const name = useProjectName(path);
    const picked = useChatsStore((s) => s.activeChatId === null && s.newChatCwd === path);
    const [renaming, setRenaming] = useState(false);
    const { keep, finalFocus } = useKeepFocus();
    return (
        <Group
            foldKey={projectKey(path)}
            project={path}
            name={name}
            picked={picked}
            field={renaming && <ProjectRenameField path={path} onDone={() => setRenaming(false)} />}
            list={list}
            drafts={drafts}
            statuses={statuses}
            row={row}
            forceOpen={narrowed}
            loading={loading}
            menu={
                <ProjectMenuItems
                    path={path}
                    onRename={() => {
                        keep();
                        setRenaming(true);
                    }}
                />
            }
            finalFocus={finalFocus}
            action={<NewChat path={path} name={name} />}
            dimmed={dragged}
            onPress={onPress}
        />
    );
}

/** A project header's "+": a new chat in its folder. */
function NewChat({ path, name }: { path: string; name: string }) {
    return (
        <button
            type="button"
            onClick={() => chats.startNew(path)}
            aria-label={`New chat in ${name}`}
            className={cn(
                ROW_ACTION,
                "right-1 group-hover/head:opacity-100 group-has-[[data-popup-open]]/head:opacity-100"
            )}
        >
            <PlusIcon className="size-3.5" />
        </button>
    );
}

/**
 * A foldable group of chats under a caret and a name (a project or Drafts),
 * its count at the header's end, with an optional hover `action` there. With
 * `footer` (Archived), the header is a row with that icon instead, kept at
 * the list's bottom, past a hairline, and in view while folded.
 * Lists its new-chat drafts, then the first few chats; the open chat and
 * chats that aren't idle always show. A chat with
 * chats its agent started can hide those (`Family`). Folded, its
 * header says what's inside: what its chats are doing, else how many it has.
 * With `menu`, the header's "⋯" (on hover, left of `action`) and a
 * right-click open it.
 */
function Group({
    foldKey,
    project,
    name,
    picked = false,
    footer,
    field,
    list,
    count = list.length,
    drafts = NO_DRAFTS,
    statuses,
    row,
    menu,
    finalFocus,
    action,
    forceOpen = false,
    loading = false,
    dimmed = false,
    onPress
}: {
    foldKey: string;
    /** The project's path, which the drag finds the group by. */
    project?: string;
    name: string;
    /** Lifts the name: the new-chat view is open on this project. */
    picked?: boolean;
    /** The leading icon of a group that's the list's footer row. */
    footer?: ReactNode;
    /** The name being edited: shown in place of the header's button. */
    field?: ReactNode;
    list: Chat[];
    /** At the header's end; how many chats it has by default. */
    count?: number;
    /** New chats' unsent prompts, listed above the chats, all of them. */
    drafts?: NewChatDraft[];
    statuses: Statuses["of"];
    row: Row;
    /** The header menu's items. */
    menu?: ReactNode;
    /** For the menus' content (`useKeepFocus`). */
    finalFocus?: () => boolean;
    action?: ReactNode;
    /** Stepped back, while it's being dragged. */
    dimmed?: boolean;
    onPress?: (event: PointerEvent<HTMLElement>) => void;
    /** A narrowed list: unfolded, every chat listed. */
    forceOpen?: boolean;
    /** Its chats aren't read yet: placeholder rows stand in for them. */
    loading?: boolean;
}) {
    const saved = useSidebarStore((s) => isCollapsed(s.collapsed, foldKey));
    const toggle = useSidebarStore((s) => s.toggle);
    const collapsed = saved && !forceOpen;
    const [expanded, setExpanded] = useState(false);
    const openId = useChatsStore((s) => s.activeChatId);

    // Chats under one the user folded stay out of the list, but for the open chat.
    const folded = useSidebarStore((s) => s.folded);
    const roots = rootsOf(list);
    const under = new Map<string, Chat[]>();
    for (const chat of list) {
        const root = roots.get(chat.id);
        if (root) under.set(root, [...(under.get(root) ?? []), chat]);
    }
    const tucked = (chat: Chat) => {
        const root = roots.get(chat.id);
        return !forceOpen && root !== undefined && !!folded[root] && chat.id !== openId;
    };
    const listed = list.filter((chat) => !tucked(chat));

    const all = expanded || forceOpen;
    const visible = all
        ? listed
        : listed.filter((chat, index) => index < GROUP_LIMIT || chat.id === openId || statuses.has(chat.id));
    const hidden = listed.length - visible.length;
    const shown = new Set(visible.map((chat) => chat.id));
    const family = (chat: Chat): Family => {
        const root = roots.get(chat.id);
        const kids = forceOpen ? [] : (under.get(chat.id) ?? []);
        return {
            nested: root !== undefined && shown.has(root),
            kids: kids.length,
            folded: !!folded[chat.id],
            tucked: kids.filter(tucked)
        };
    };
    // Folded, the name shimmers for the working chats it hides.
    const working = collapsed && list.some((chat) => statuses.get(chat.id) === "working");

    const caret = <CaretRightIcon className={cn("size-3 shrink-0", !collapsed && "rotate-90")} />;
    const summary = (
        <Summary
            list={list}
            count={count}
            statuses={collapsed ? statuses : undefined}
            // The actions show over it.
            className={cn(
                footer && "text-[11px]",
                action && "group-hover/head:hidden group-has-[[data-popup-open]]/head:hidden"
            )}
        />
    );

    const headProps = { className: "group/head relative", onPointerDown: onPress };
    const head = field ? (
        <div className="flex h-6.5 items-center gap-1.5 rounded-md border border-border bg-bg px-[7px] text-muted transition-colors duration-150 focus-within:border-muted/60">
            {caret}
            {field}
        </div>
    ) : footer ? (
        <button
            type="button"
            onClick={() => toggle(foldKey)}
            aria-expanded={!collapsed}
            className={cn(rowClassName(false), !collapsed && "text-text")}
        >
            <span className="flex w-3.5 shrink-0 justify-center">{footer}</span>
            <span className={cn("min-w-0 truncate", working && "shimmer text-muted")}>{name}</span>
            {summary}
        </button>
    ) : (
        <>
            <button
                type="button"
                onClick={() => toggle(foldKey)}
                aria-expanded={!collapsed}
                className={cn(
                    "flex h-6.5 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium outline-none",
                    "transition-colors duration-150 hover:text-text focus-visible:bg-hover/60 focus-visible:text-text",
                    "group-has-[[data-popup-open]]/head:text-text",
                    picked ? "text-text" : "text-muted",
                    // Room for the actions, which show over its end.
                    action && "group-hover/head:pr-14 group-has-[[data-popup-open]]/head:pr-14"
                )}
            >
                {caret}
                <span className={cn("min-w-0 truncate", working && "shimmer")}>{name}</span>
                {summary}
            </button>
            {menu && (
                <Menu>
                    <Menu.Trigger
                        aria-label={`Options for ${name}`}
                        className={cn(ROW_ACTION, "right-7 group-hover/head:opacity-100")}
                    >
                        <DotsThreeIcon className="size-3.5" weight="bold" />
                    </Menu.Trigger>
                    <Menu.Content
                        side="right"
                        align="start"
                        sideOffset={8}
                        finalFocus={finalFocus}
                        className="w-48 min-w-0"
                    >
                        {menu}
                    </Menu.Content>
                </Menu>
            )}
            {action}
        </>
    );

    return (
        <section
            data-project={project}
            className={cn(
                "transition-opacity duration-150",
                dimmed && "opacity-50",
                // The list's footer: past a hairline at the panel's bottom (the
                // list's padding taken back), held there while folded.
                footer && "-mx-2 mt-auto -mb-1 border-t border-border/80 px-2 py-1.5",
                footer && collapsed && "sticky -bottom-1 z-10 bg-bg"
            )}
        >
            {menu ? (
                <ContextMenu>
                    <ContextMenu.Trigger {...headProps}>{head}</ContextMenu.Trigger>
                    <ContextMenu.Content finalFocus={finalFocus} className="w-48 min-w-0">
                        {menu}
                    </ContextMenu.Content>
                </ContextMenu>
            ) : (
                <div {...headProps}>{head}</div>
            )}

            {!collapsed && (
                <div className="flex flex-col">
                    {drafts.map((draft) => (
                        <DraftRow key={draft.key} draft={draft} />
                    ))}
                    {loading && (
                        <Skeleton.Group label={`Loading ${name}'s chats`}>
                            <RowsSkeleton />
                        </Skeleton.Group>
                    )}
                    {!loading && list.length === 0 && drafts.length === 0 && (
                        <p className="flex h-7 items-center pl-7.5 text-xs text-muted">No chats</p>
                    )}
                    {!loading && visible.map((chat) => row(chat, family(chat)))}
                    {!loading && (hidden > 0 || (expanded && listed.length > GROUP_LIMIT)) && !forceOpen && (
                        <button
                            type="button"
                            onClick={() => setExpanded((e) => !e)}
                            className="flex h-7 items-center rounded-md pl-7.5 text-left text-xs text-muted outline-none transition-colors duration-150 hover:text-text focus-visible:text-text"
                        >
                            {expanded ? "Show less" : `Show ${hidden} more`}
                        </button>
                    )}
                </div>
            )}
        </section>
    );
}

/** A group's chats still being read: a few rows, a mark, a title and an age each. */
function RowsSkeleton() {
    return (
        <div className="flex flex-col">
            {[124, 88, 148].map((width) => (
                <div key={width} className="flex h-7.5 items-center gap-2 px-2">
                    <Skeleton className="size-3.5 shrink-0 rounded-sm" />
                    <Skeleton className="h-3 max-w-[60%] rounded-sm" style={{ width }} />
                    <Skeleton className="ml-auto h-2.5 w-5 rounded-sm" />
                </div>
            ))}
        </div>
    );
}

/**
 * A group header's end: with `statuses` (folded), what its chats are doing,
 * most urgent first; else, or with none doing anything, `count`.
 */
function Summary({
    list,
    count,
    statuses,
    className
}: {
    list: Chat[];
    count: number;
    statuses?: Statuses["of"];
    className?: string;
}) {
    const counts = statuses ? countStatuses(list, statuses) : null;
    const live = counts ? present(counts) : [];
    if (!live.length && !count) return null;
    return (
        <span className={cn("ml-auto flex shrink-0 items-center gap-2 pl-2 font-normal tabular-nums", className)}>
            {counts && live.length ? (
                live.map((status) => (
                    <span
                        key={status}
                        className="flex items-center gap-1"
                        title={`${counts[status]} ${STATUS[status].label.toLowerCase()}`}
                    >
                        <span
                            role="img"
                            aria-label={STATUS[status].label}
                            className={cn("size-1.5 rounded-full", STATUS[status].className)}
                        />
                        {counts[status] > 1 && counts[status]}
                    </span>
                ))
            ) : (
                <span className="opacity-70">{count}</span>
            )}
        </span>
    );
}
