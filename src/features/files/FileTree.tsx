import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import type { WorkspaceEntry } from "@/proto";
import { cn } from "@/lib/cn";
import { ContextMenu, FileIcon, useInlineRename } from "@/ui";
import { renameEntry } from "./actions";
import { EntryMenu, FolderCaret, GitBadge } from "./EntryParts";
import { loadFolder } from "./listing";
import { MARK_TEXT, rowClass, type GitMarks } from "./rows";
import { files, useExpanded, useFilesStore } from "./store";
import { childrenByFolder, nameOf, parentOf, visibleRows, type TreeRow } from "./tree";

/** Indent per tree level, in px. */
const INDENT = 12;

/**
 * The folder's tree: folders open and close in place; arrows move the pick,
 * as in an editor; F2 renames it and Delete deletes it.
 */
export function FileTree({
    root,
    entries,
    git,
    renaming,
    onRename,
    onRenameEnd,
    onDelete
}: {
    root: string;
    entries: readonly WorkspaceEntry[];
    git: GitMarks;
    /** The entry whose name is being edited, by path. */
    renaming: string | null;
    onRename: (entry: WorkspaceEntry) => void;
    onRenameEnd: () => void;
    onDelete: (entry: WorkspaceEntry) => void;
}) {
    const children = useMemo(() => childrenByFolder(entries), [entries]);
    const expandedList = useExpanded(root);
    const expanded = useMemo(() => new Set(expandedList), [expandedList]);
    const rows = useMemo(() => visibleRows(children, expanded), [children, expanded]);
    const byPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
    // An open ignored folder wasn't walked into: list it now.
    useEffect(() => {
        for (const path of expandedList) {
            const entry = byPath.get(path);
            if (entry?.dir && entry.ignored) loadFolder(root, path);
        }
    }, [root, expandedList, byPath]);
    const selected = useFilesStore((s) => s.selected[root]);
    const at = rows.findIndex((row) => row.entry.path === selected);
    // The row Tab lands on: the pick while it's shown, else the first.
    const cursor = rows[at >= 0 ? at : 0]?.entry.path;
    const treeRef = useRef<HTMLDivElement>(null);

    const rowEl = (path: string) =>
        treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);

    // Keeps the pick in view, as after revealing it from a search.
    useEffect(() => {
        if (selected) rowEl(selected)?.scrollIntoView({ block: "nearest" });
    }, [selected]);

    const activate = ({ entry }: TreeRow) => {
        if (entry.dir) {
            files.select(root, entry.path);
            files.toggleFolder(root, entry.path);
        } else {
            files.open(root, entry.path);
        }
    };

    const moveTo = (path: string | undefined) => {
        if (path === undefined) return;
        files.select(root, path);
        rowEl(path)?.focus();
    };

    const focusRow = (path: string) => requestAnimationFrame(() => rowEl(path)?.focus());

    const submitRename = async (entry: WorkspaceEntry, name: string, byKey: boolean) => {
        onRenameEnd();
        if (byKey) focusRow(entry.path);
        const to = await renameEntry(root, entry, name);
        // Its row is a new one; back to it unless focus went elsewhere meanwhile.
        const active = document.activeElement;
        if (to && byKey && (active === document.body || treeRef.current?.contains(active))) focusRow(to);
    };

    const cancelRename = (entry: WorkspaceEntry, byKey: boolean) => {
        onRenameEnd();
        if (byKey) focusRow(entry.path);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // A row's menu is portalled, but its keys still bubble here.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        const index = Math.max(at, 0);
        const row = rows[index];
        if (!row) return;
        const { entry } = row;
        const handled = (() => {
            switch (event.key) {
                case "ArrowDown":
                    moveTo(rows[Math.min(index + 1, rows.length - 1)]?.entry.path);
                    return true;
                case "ArrowUp":
                    moveTo(rows[Math.max(index - 1, 0)]?.entry.path);
                    return true;
                case "Home":
                    moveTo(rows[0]?.entry.path);
                    return true;
                case "End":
                    moveTo(rows.at(-1)?.entry.path);
                    return true;
                case "ArrowRight":
                    if (!entry.dir) return false;
                    if (row.open) moveTo(rows[index + 1]?.entry.path);
                    else files.setFolderOpen(root, entry.path, true);
                    return true;
                case "ArrowLeft":
                    if (row.open) files.setFolderOpen(root, entry.path, false);
                    else if (row.depth > 0) moveTo(parentOf(entry.path));
                    return true;
                case "Enter":
                case " ":
                    activate(row);
                    return true;
                case "F2":
                    onRename(entry);
                    return true;
                case "Delete":
                    onDelete(entry);
                    return true;
                default:
                    return false;
            }
        })();
        if (handled) event.preventDefault();
    };

    return (
        <div
            ref={treeRef}
            role="tree"
            aria-label="Files"
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-1 pb-2"
        >
            {rows.map((row) => {
                const { entry, depth, open } = row;
                const name = nameOf(entry.path);
                const editing = entry.path === renaming;
                const mark = git.marks.get(entry.path);
                return (
                    <ContextMenu key={entry.path}>
                        <ContextMenu.Trigger
                            role="treeitem"
                            aria-level={depth + 1}
                            aria-expanded={entry.dir ? open : undefined}
                            aria-selected={entry.path === selected}
                            data-path={entry.path}
                            tabIndex={entry.path === cursor ? 0 : -1}
                            onClick={() => activate(row)}
                            onContextMenu={() => files.select(root, entry.path)}
                            style={{ paddingLeft: 6 + depth * INDENT }}
                            className={rowClass(entry.path === selected)}
                        >
                            {entry.dir ? <FolderCaret open={open} /> : <span className="size-2.5 shrink-0" />}
                            <FileIcon
                                name={name}
                                folder={entry.dir}
                                open={open}
                                className={cn("size-3.5", entry.ignored && "opacity-50")}
                            />
                            {editing ? (
                                <RenameField
                                    entry={entry}
                                    onSubmit={(next, byKey) => void submitRename(entry, next, byKey)}
                                    onCancel={(byKey) => cancelRename(entry, byKey)}
                                />
                            ) : (
                                <span
                                    className={cn(
                                        "min-w-0 truncate",
                                        entry.ignored && "opacity-50",
                                        mark && MARK_TEXT[mark]
                                    )}
                                >
                                    {name}
                                </span>
                            )}
                            <GitBadge entry={entry} git={git} />
                        </ContextMenu.Trigger>
                        <EntryMenu root={root} entry={entry} onRename={onRename} onDelete={onDelete} />
                    </ContextMenu>
                );
            })}
        </div>
    );
}

/**
 * An entry's name in place, editable: Enter or leaving saves, Escape cancels.
 * `byKey` says a key ended it, so the row can take focus back.
 */
function RenameField({
    entry,
    onSubmit,
    onCancel
}: {
    entry: WorkspaceEntry;
    onSubmit: (name: string, byKey: boolean) => void;
    onCancel: (byKey: boolean) => void;
}) {
    const name = nameOf(entry.path);
    const { finish, value, inputProps } = useInlineRename({
        // A file's name up to its extension, which usually stays.
        select: (field) => {
            const dot = entry.dir ? -1 : name.lastIndexOf(".");
            field.setSelectionRange(0, dot > 0 ? dot : name.length);
        },
        onEnter: () => end(true, true),
        onEscape: () => end(false, true),
        onBlur: () => end(true, false)
    });

    const end = (save: boolean, byKey: boolean) =>
        finish(() => {
            const next = value();
            // Blank keeps the current name.
            if (save && next && next !== name) onSubmit(next, byKey);
            else onCancel(byKey);
        });

    return (
        <input
            {...inputProps}
            // The tree's keys and the row's click aren't for the field.
            onKeyDown={(event) => {
                event.stopPropagation();
                inputProps.onKeyDown(event);
            }}
            onClick={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.stopPropagation()}
            defaultValue={name}
            aria-label="Name"
            spellCheck={false}
            autoComplete="off"
            className="-ml-1 h-5 min-w-0 flex-1 cursor-text rounded-sm bg-transparent px-1 text-xs text-text outline-none ring-1 ring-border select-text"
        />
    );
}
