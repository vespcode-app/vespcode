import { useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import {
    ArchiveIcon,
    CaretRightIcon,
    DotsThreeIcon,
    NotePencilIcon,
    PlusIcon
} from "@phosphor-icons/react";
import { chats, useChatsStore } from "@/features/chats";
import { ProjectIcon, projects, useProjectName, useProjectNames } from "@/features/projects";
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
import { ROW_ACTION } from "./rows";
import { STATUS, type LiveStatus } from "./status";
import { StatusMark } from "./StatusMark";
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
 * Every project's chats, then Archived. A chat stays in its project whatever
 * it's doing; its row says what that is. New chats' unsent prompts lead
 * their project's list (`DraftRow`); ones with no project sit in Drafts, on
 * top. A search or a status filter (`StatusFilter`) narrows the list, drafts
 * left out. Projects are dragged by their header into the order the user
 * wants (not while the list is narrowed).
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
            <p className="px-2 py-6 text-center text-xs text-muted/75">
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
                        <div className="flex h-7 items-center gap-2 pl-2">
                            <Skeleton className="size-4 rounded-sm" />
                            <Skeleton className="h-3 rounded-sm" style={{ width }} />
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
                <p className="px-2 py-6 text-center text-xs text-muted/75">
                    {query.trim() ? `No chats match “${query.trim()}”.` : "No chats."}
                </p>
            ) : (
                <div ref={list} className="flex flex-col gap-2.5">
                    {!narrowed && loose.length > 0 && (
                        <Group
                            foldKey={DRAFTS}
                            icon={<NotePencilIcon className="size-4 shrink-0 text-muted/75" />}
                            name="Drafts"
                            list={NO_CHATS}
                            drafts={loose}
                            statuses={statuses.of}
                            row={row}
                            quiet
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
                            icon={<ArchiveIcon className="size-4 shrink-0 text-muted/75" />}
                            name="Archived"
                            list={shown.archived}
                            statuses={statuses.of}
                            row={row}
                            forceOpen={narrowed}
                            loading={loading}
                            quiet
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

/** A project's icon, tinted while the new-chat view is open on it. */
function Icon({ path }: { path: string }) {
    const picked = useChatsStore((s) => s.activeChatId === null && s.newChatCwd === path);
    return <ProjectIcon path={path} selected={picked} />;
}

/**
 * A project's group: its chats under its icon and name (the user's, else the
 * folder's). Its header's "⋯" and a right-click open its menu
 * (`ProjectMenuItems`); Rename edits the name in place.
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
    const [renaming, setRenaming] = useState(false);
    const { keep, finalFocus } = useKeepFocus();
    return (
        <Group
            foldKey={projectKey(path)}
            project={path}
            icon={<Icon path={path} />}
            name={name}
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
            className={cn(ROW_ACTION, "right-1.5 group-hover/head:opacity-100")}
        >
            <PlusIcon className="size-3.5" />
        </button>
    );
}

/**
 * A foldable group of chats under an icon and a name (a project, Drafts or
 * Archived), with an optional hover `action` on the right. Lists its
 * new-chat drafts, then the first few chats; the open chat and chats that
 * aren't idle always show. A chat with
 * chats its agent started can hide those (`Family`). Folded, its
 * header says what's inside: what its chats are doing, else how many it has.
 * With `menu`, the header's "⋯" (on hover, left of `action`) and a
 * right-click open it.
 */
function Group({
    foldKey,
    project,
    icon,
    name,
    field,
    list,
    drafts = NO_DRAFTS,
    statuses,
    row,
    quiet = false,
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
    icon: ReactNode;
    name: string;
    /** The name being edited: shown in place of the header's button. */
    field?: ReactNode;
    list: Chat[];
    /** New chats' unsent prompts, listed above the chats, all of them. */
    drafts?: NewChatDraft[];
    statuses: Statuses["of"];
    row: Row;
    /** A muted name, for a group that isn't a project. */
    quiet?: boolean;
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

    const headProps = { className: "group/head relative", onPointerDown: onPress };
    const head = field ? (
        <div className="flex h-7 items-center gap-2 rounded-md bg-raised pr-1.5 pl-2 ring-1 ring-border">
            {icon}
            {field}
        </div>
    ) : (
        <>
            <button
                type="button"
                onClick={() => toggle(foldKey)}
                aria-expanded={!collapsed}
                className={cn(
                    "flex h-7 w-full items-center gap-2 rounded-md pr-1.5 pl-2 text-left text-xs font-medium outline-none",
                    "transition-colors hover:bg-raised hover:text-text",
                    "focus-visible:ring-1 focus-visible:ring-muted/50",
                    "group-has-[[data-popup-open]]/head:bg-raised",
                    quiet ? "text-muted" : "text-text"
                )}
            >
                {icon}
                <span className={cn("min-w-0 truncate", working && "shimmer text-muted")}>{name}</span>
                <CaretRightIcon
                    weight="bold"
                    className={cn(
                        "size-2.5 shrink-0 text-muted/60 transition-transform duration-150",
                        !collapsed && "rotate-90"
                    )}
                />
                {collapsed && (
                    <Summary
                        list={list}
                        statuses={statuses}
                        // The actions show over it.
                        className={cn(
                            action && "group-hover/head:invisible group-has-[[data-popup-open]]/head:invisible"
                        )}
                    />
                )}
            </button>
            {menu && (
                <Menu>
                    <Menu.Trigger
                        aria-label={`Options for ${name}`}
                        className={cn(
                            ROW_ACTION,
                            "right-7 group-hover/head:opacity-100",
                            "data-[popup-open]:bg-border data-[popup-open]:text-text data-[popup-open]:opacity-100"
                        )}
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
        <section data-project={project} className={cn("transition-opacity duration-100", dimmed && "opacity-50")}>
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
                <div className="flex flex-col gap-px">
                    {drafts.map((draft) => (
                        <DraftRow key={draft.key} draft={draft} />
                    ))}
                    {loading && (
                        <Skeleton.Group label={`Loading ${name}'s chats`}>
                            <RowsSkeleton />
                        </Skeleton.Group>
                    )}
                    {!loading && list.length === 0 && drafts.length === 0 && (
                        <p className="py-1 pl-8 text-[11px] text-muted/75">No chats</p>
                    )}
                    {!loading && visible.map((chat) => row(chat, family(chat)))}
                    {!loading && (hidden > 0 || (expanded && listed.length > GROUP_LIMIT)) && !forceOpen && (
                        <button
                            type="button"
                            onClick={() => setExpanded((e) => !e)}
                            className="h-6 rounded-md pl-8 text-left text-[11px] text-muted/75 outline-none transition-colors hover:text-text/85 focus-visible:text-text/85"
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
        <div className="flex flex-col gap-px">
            {[124, 88, 148].map((width) => (
                <div key={width} className="flex h-7 items-center gap-2 pr-1.5 pl-2">
                    <span className="flex w-4 shrink-0 justify-center">
                        <Skeleton className="size-3 rounded-sm" />
                    </span>
                    <Skeleton className="h-3 max-w-[60%] rounded-sm" style={{ width }} />
                    <Skeleton className="ml-auto h-2.5 w-5 rounded-sm" />
                </div>
            ))}
        </div>
    );
}

/** A folded group's right end: its chats' statuses, most urgent first, else how many chats it has. */
function Summary({
    list,
    statuses,
    className
}: {
    list: Chat[];
    statuses: Statuses["of"];
    className?: string;
}) {
    const counts = countStatuses(list, statuses);
    const live = present(counts);
    return (
        <span
            className={cn(
                "ml-auto flex shrink-0 items-center gap-1.5 pl-1 text-[11px] font-normal text-muted/75 tabular-nums",
                className
            )}
        >
            {live.length === 0 && list.length > 0 && list.length}
            {live.map((status) => (
                <span key={status} className="flex items-center" title={`${counts[status]} ${STATUS[status].label.toLowerCase()}`}>
                    <StatusMark status={status} />
                    {counts[status] > 1 && <span className="text-text/85">{counts[status]}</span>}
                </span>
            ))}
        </span>
    );
}
