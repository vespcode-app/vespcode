import type { ReactNode } from "react";
import {
    ArchiveIcon,
    ArrowLeftIcon,
    ArrowRightIcon,
    ArrowsClockwiseIcon,
    ArrowsOutIcon,
    CheckIcon,
    ClockCounterClockwiseIcon,
    DownloadSimpleIcon,
    FileMagnifyingGlassIcon,
    FolderPlusIcon,
    GearSixIcon,
    GitDiffIcon,
    GlobeIcon,
    MagnifyingGlassIcon,
    NotePencilIcon,
    PaletteIcon,
    PushPinIcon,
    PushPinSlashIcon,
    QuestionIcon,
    SidebarSimpleIcon,
    SquareSplitHorizontalIcon,
    TerminalWindowIcon,
    TreeStructureIcon,
    XIcon,
    type Icon
} from "@phosphor-icons/react";
import { useCurrentFolder } from "@/features/changes/open";
import { usePatchNotesStore } from "@/features/changelog";
import { activity, chats, chatTitle, useChatsStore } from "@/features/chats";
import { openFileTab } from "@/features/editor/open";
import { rankEntries, useWorkspaceFiles } from "@/features/files";
import { HarnessMark } from "@/features/models";
import { pickProject, ProjectIcon, useHiddenFolders, useProjectNames, useProjects } from "@/features/projects";
import { SETTINGS_PAGES } from "@/features/settings/pages";
import { useSettingsStore } from "@/features/settings/store";
import { useStatuses } from "@/features/sidebar/groups";
import { StatusMark } from "@/features/sidebar/StatusMark";
import { useShownChats } from "@/features/tabs/panes";
import { isLoneNewTab, tabs, useCanGo, useCanSplit, useTabsStore } from "@/features/tabs/store";
import { allThemes, useThemesStore } from "@/features/theme/store";
import { checkNow } from "@/features/updater";
import { ACTIONS, canRunAction, runAction, type ActionId } from "@/keybindings";
import { tildifyHome } from "@/lib/home";
import { splitPath } from "@/lib/paths";
import { isTauri } from "@/lib/platform";
import { timeAgo, useMinuteClock } from "@/lib/time";
import { FileIcon, toast } from "@/ui";
import { searchGroups } from "./search";

export type PaletteItem = {
    id: string;
    label: string;
    icon: ReactNode;
    /** Muted, after the label. */
    detail?: string;
    /** At the row's right end. */
    trailing?: ReactNode;
    /** The action whose shortcut shows at the row's right end. */
    action?: ActionId;
    /** More to search by. */
    words?: string;
    run: () => void;
    /** What Mod+Enter or a Mod+click does instead: opens it in a tab of its own. */
    runInTab?: () => void;
};

export type PaletteGroup = {
    id: string;
    title: string;
    items: PaletteItem[];
    /** The most rows it shows while searching. */
    limit?: number;
};

/** The chats listed before anything is typed. */
const RECENT_CHATS = 5;
const FILES_LIMIT = 8;
/** Shorter than this finds too many files to be any use. */
const MIN_FILE_QUERY = 2;

/** The actions listed: not the palette's own, nor tabs by number, whose chats are listed anyway. */
const ACTION_ICONS: Partial<Record<ActionId, Icon>> = {
    openSettings: GearSixIcon,
    toggleSidebar: SidebarSimpleIcon,
    toggleRightSidebar: SidebarSimpleIcon,
    toggleFilePanel: TreeStructureIcon,
    searchInFiles: FileMagnifyingGlassIcon,
    findInChat: MagnifyingGlassIcon,
    maximizeTabsPanel: ArrowsOutIcon,
    newTerminal: TerminalWindowIcon,
    newBrowserTab: GlobeIcon,
    showChanges: GitDiffIcon,
    showHistory: ClockCounterClockwiseIcon,
    goBack: ArrowLeftIcon,
    goForward: ArrowRightIcon,
    archiveChat: ArchiveIcon,
    refresh: ArrowsClockwiseIcon,
    newTab: NotePencilIcon,
    splitChat: SquareSplitHorizontalIcon,
    closeTab: XIcon,
    nextTab: ArrowRightIcon,
    previousTab: ArrowLeftIcon
};

const glyph = (Glyph: Icon) => <Glyph className="size-3.5 text-muted" />;

/** The palette's rows for `query` (trimmed), in groups; before anything is typed, recent chats and every command. */
export function usePaletteGroups(query: string): PaletteGroup[] {
    const { recent, all } = useChatItems();
    const commands: PaletteGroup = { id: "commands", title: "Commands", items: useCommandItems() };
    const projects: PaletteGroup = { id: "projects", title: "New chat in", items: useProjectItems() };
    const settings: PaletteGroup = { id: "settings", title: "Settings", items: PAGE_ITEMS };
    const themes: PaletteGroup = { id: "themes", title: "Themes", items: useThemeItems(), limit: Infinity };
    const files: PaletteGroup = { id: "files", title: "Files", items: useFileItems(query) };

    const groups = query
        ? [
              ...searchGroups(query, [commands, { id: "chats", title: "Chats", items: all }, projects, settings, themes]),
              // Found letter by letter, so loosely: after the rest.
              files
          ]
        : [{ id: "chats", title: "Recent chats", items: recent }, commands];
    return groups.filter((group) => group.items.length > 0);
}

/** Chats not on screen, latest first; `recent` is a few of them, without archived ones and those agents started. */
function useChatItems(): { recent: PaletteItem[]; all: PaletteItem[] } {
    const list = useChatsStore((s) => s.chats);
    const shown = useShownChats();
    const hidden = useHiddenFolders();
    const statuses = useStatuses();
    const nameOf = useProjectNames();
    const now = useMinuteClock();

    const listed = list.filter((chat) => !shown.has(chat.id) && !hidden.has(chat.cwd));
    const toItem = (chat: (typeof listed)[number]): PaletteItem => {
        const status = statuses.of.get(chat.id);
        return {
            id: `chat:${chat.id}`,
            label: chatTitle(chat),
            icon: <HarnessMark harness={chat.config.harness} className="size-3.5 shrink-0" />,
            detail: chat.archived ? `${nameOf(chat.cwd)} · Archived` : nameOf(chat.cwd),
            words: nameOf(chat.cwd),
            trailing: (
                <>
                    {status && <StatusMark status={status} />}
                    <span className="tabular-nums">{timeAgo(activity(chat), now)}</span>
                </>
            ),
            run: () => chats.select(chat.id),
            runInTab: () => tabs.open(chat.id)
        };
    };
    return {
        // One an agent started is its parent's business until it needs the user.
        recent: listed
            .filter((c) => !c.archived && (c.parentChatId == null || statuses.of.get(c.id) === "asking"))
            .slice(0, RECENT_CHATS)
            .map(toItem),
        all: listed.map(toItem)
    };
}

/** Every action that would do something now, then the commands that have no shortcut. */
function useCommandItems(): PaletteItem[] {
    const folder = useCurrentFolder();
    const chat = useChatsStore((s) => s.chats.find((c) => c.id === s.activeChatId));
    const tabList = useTabsStore((s) => s.tabs);
    const activeTab = useTabsStore((s) => s.activeId);
    const canSplit = useCanSplit(activeTab);
    const canBack = useCanGo(-1);
    const canForward = useCanGo(1);

    const available: Partial<Record<ActionId, boolean>> = {
        showChanges: !!folder,
        showHistory: !!folder,
        searchInFiles: !!folder,
        goBack: canBack,
        goForward: canForward,
        archiveChat: !!chat,
        splitChat: canSplit,
        closeTab: !isLoneNewTab(tabList),
        nextTab: tabList.length > 1,
        previousTab: tabList.length > 1
    };

    const actions = ACTIONS.flatMap((action): PaletteItem[] => {
        const Glyph = ACTION_ICONS[action.id];
        if (!Glyph || available[action.id] === false || !canRunAction(action.id)) return [];
        return [
            {
                id: `action:${action.id}`,
                label: action.id === "archiveChat" && chat?.archived ? "Unarchive chat" : action.label,
                icon: glyph(Glyph),
                words: action.keywords,
                action: action.id,
                run: () => runAction(action.id)
            }
        ];
    });

    const others: PaletteItem[] = [];
    if (chat && !chat.archived) {
        const pinned = chat.pinnedAt != null;
        others.push({
            id: "command:pin",
            label: pinned ? "Unpin chat" : "Pin chat",
            icon: glyph(pinned ? PushPinSlashIcon : PushPinIcon),
            words: "pin unpin chat top sidebar",
            run: () =>
                void chats.setPinned(chat.id, !pinned).catch((error: unknown) =>
                    toast.error({
                        title: `Couldn't ${pinned ? "unpin" : "pin"} the chat`,
                        description: String(error)
                    })
                )
        });
    }
    // No native dialog or updater in a browser-only run.
    if (isTauri) {
        others.push(
            {
                id: "command:add-project",
                label: "Add project",
                icon: glyph(FolderPlusIcon),
                words: "add open project folder new",
                run: () =>
                    void pickProject().then((path) => {
                        if (path) chats.startNew(path);
                    })
            },
            {
                id: "command:update",
                label: "Check for updates",
                icon: glyph(DownloadSimpleIcon),
                words: "check update upgrade version release",
                run: () => {
                    useSettingsStore.getState().open("about");
                    void checkNow();
                }
            }
        );
    }
    others.push({
        id: "command:notes",
        label: "Patch notes",
        icon: glyph(QuestionIcon),
        words: "patch notes changelog what's new release version",
        run: () => usePatchNotesStore.getState().open()
    });
    return [...actions, ...others];
}

function useProjectItems(): PaletteItem[] {
    const paths = useProjects();
    const nameOf = useProjectNames();
    return paths.map((path) => ({
        id: `project:${path}`,
        label: nameOf(path),
        icon: <ProjectIcon path={path} className="size-3.5" />,
        detail: tildifyHome(path),
        words: `new chat in project folder ${path}`,
        run: () => chats.startNew(path)
    }));
}

const PAGE_ITEMS: PaletteItem[] = SETTINGS_PAGES.map(({ id, label, icon }) => ({
    id: `settings:${id}`,
    label,
    icon: glyph(icon),
    words: "settings preferences options",
    run: () => useSettingsStore.getState().open(id)
}));

function useThemeItems(): PaletteItem[] {
    const user = useThemesStore((s) => s.user);
    const current = useSettingsStore((s) => s.settings.appearance.theme);
    return Object.keys(allThemes(user)).map((name) => ({
        id: `theme:${name}`,
        label: name,
        icon: glyph(PaletteIcon),
        words: "theme color colour",
        trailing: name === current && <CheckIcon aria-label="In use" className="size-3.5" />,
        run: () => void useSettingsStore.getState().update({ appearance: { theme: name } })
    }));
}

/** The open folder's files. */
function useFileItems(query: string): PaletteItem[] {
    const folder = useCurrentFolder() ?? "";
    const entries = useWorkspaceFiles(folder, true);
    if (!entries || query.length < MIN_FILE_QUERY) return [];
    const found = rankEntries(
        query,
        entries.filter((entry) => !entry.dir),
        FILES_LIMIT
    );
    return found.map(({ path }) => {
        const { folder: parent, name } = splitPath(path);
        return {
            id: `file:${path}`,
            label: name,
            icon: <FileIcon name={name} />,
            detail: parent.replace(/\/$/, ""),
            run: () => void openFileTab(folder, path)
        };
    });
}
