import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowClockwiseIcon, EyeIcon, EyeSlashIcon, ListMagnifyingGlassIcon } from "@phosphor-icons/react";
import type { WorkspaceEntry } from "@/proto";
import { gitMarks, refreshGitStatus, useGitStatus, type GitMark } from "@/features/git/status";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { CollapseAllIcon, ConfirmDialog, IconButton, SearchField, SearchToggles, useLastNonNull } from "@/ui";
import { trashEntry } from "./actions";
import { Note, RowsSkeleton } from "./EntryParts";
import { FileTree } from "./FileTree";
import { FolderSwitch } from "./FolderSwitch";
import { useFilesRoot } from "./root";
import { rankEntries, refreshFiles, useOpenedFolders, useWorkspaceFiles } from "./listing";
import type { GitMarks } from "./rows";
import { SearchResults, TextResults } from "./SearchResults";
import { files, useFilesStore } from "./store";
import { searchText, useTextSearch } from "./textSearch";
import { nameOf } from "./tree";

/** Search results shown at most. */
const RESULT_LIMIT = 200;

const NO_MARKS: ReadonlyMap<string, GitMark> = new Map();

/**
 * The file panel's content: a search over the chat folder's files, then its
 * tree (or, while searching, the best matches). The search goes by the
 * files' names or, switched to it, through their text, listing each file's
 * matching lines. Listed while `shown`. A right-click on an entry opens its
 * menu: Add to chat, Open in terminal (a folder), Copy path, Rename (in
 * place, in the tree), Delete (to the trash, once confirmed).
 */
export function FileExplorer({ shown }: { shown: boolean }) {
    // The pinned folder, else the one the open chat works in (its worktree, else its folder), or the new-chat view's pick.
    const root = useFilesRoot();
    const showIgnored = useFilesStore((s) => s.showIgnored);
    const listed = useWorkspaceFiles(root, shown, showIgnored);
    const opened = useOpenedFolders(root);
    const status = useGitStatus(root, shown);
    const git = useMemo<GitMarks>(() => ({ status, marks: status ? gitMarks(status) : NO_MARKS }), [status]);
    // With ignored files shown, what's inside the ignored folders opened so far too.
    const entries = useMemo(
        () => {
            if (!listed || !showIgnored) return listed;
            // A folder `.gitignore` stopped hiding is in the listing itself now.
            const known = new Set(listed.map((e) => e.path));
            const inside = Object.values(opened).flat().filter((e) => !known.has(e.path));
            return [...listed, ...inside];
        },
        [listed, showIgnored, opened]
    );
    const query = useFilesStore((s) => s.query);
    const searching = query.trim() !== "";
    const inText = useFilesStore((s) => s.mode) === "text";
    const caseSensitive = useFilesStore((s) => s.caseSensitive);
    const wholeWord = useFilesStore((s) => s.wholeWord);
    const regex = useFilesStore((s) => s.regex);
    // A text is looked for as typed, spaces and all.
    const textQuery = { text: inText && searching ? query : "", caseSensitive, wholeWord, regex };
    const text = useTextSearch(root, textQuery);
    const results = useMemo(
        () => (searching && !inText && entries ? rankEntries(query.trim(), entries, RESULT_LIMIT) : []),
        [searching, inText, query, entries]
    );
    const inputRef = useRef<HTMLInputElement>(null);
    // The search-in-files shortcut asked for the caret; once the panel is in.
    const focusSearch = useFilesStore((s) => s.focusSearch);
    const focusedFor = useRef(focusSearch);
    useEffect(() => {
        if (!shown || focusedFor.current === focusSearch) return;
        focusedFor.current = focusSearch;
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [shown, focusSearch]);
    const [highlighted, setHighlighted] = useState(0);
    const [lastQuery, setLastQuery] = useState(query);
    if (query !== lastQuery) {
        setLastQuery(query);
        setHighlighted(0);
    }
    const resultsRef = useRef<HTMLDivElement>(null);
    /** The entry whose name is being edited, by path. */
    const [renaming, setRenaming] = useState<string | null>(null);
    const [deleting, setDeleting] = useState<WorkspaceEntry | null>(null);

    const startRename = (entry: WorkspaceEntry) => {
        // The field is in the tree.
        files.reveal(root, entry.path);
        files.setQuery("");
        setRenaming(entry.path);
    };

    const pickResult = (entry: WorkspaceEntry) => {
        if (entry.dir) {
            // A folder shows in the tree, opened.
            files.reveal(root, entry.path);
            files.setFolderOpen(root, entry.path, true);
            files.setQuery("");
        } else {
            files.open(root, entry.path);
        }
    };

    const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === "Escape") {
            files.setQuery("");
            event.currentTarget.blur();
            return;
        }
        // The rows the arrows walk: the matching files, or the matching lines shown.
        const rows = resultsRef.current?.querySelectorAll<HTMLElement>("[data-index]");
        if (!searching || !rows || rows.length === 0) return;
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) {
            event.preventDefault();
            const next = (Math.min(highlighted, rows.length - 1) + step + rows.length) % rows.length;
            setHighlighted(next);
            rows[next]?.scrollIntoView({ block: "nearest" });
        } else if (event.key === "Enter") {
            event.preventDefault();
            rows[highlighted]?.click();
        }
    };

    return (
        <>
            {/* The folder shown, and the tree's actions. */}
            <div className="flex h-10 min-w-0 shrink-0 items-center gap-0.5 border-b border-border/80 px-2">
                <FolderSwitch root={root} />
                <IconButton
                    label="Search in files"
                    shortcut="searchInFiles"
                    aria-pressed={inText}
                    disabled={!root}
                    onClick={() => (inText ? files.setMode("names") : files.searchText())}
                    className={cn("size-7", inText && "bg-hover text-text")}
                >
                    <ListMagnifyingGlassIcon className="size-4" />
                </IconButton>
                <IconButton
                    label={showIgnored ? "Hide ignored files" : "Show ignored files"}
                    aria-pressed={showIgnored}
                    disabled={!root}
                    onClick={files.toggleIgnored}
                    className={cn("size-7", showIgnored && "bg-hover text-text")}
                >
                    {showIgnored ? <EyeIcon className="size-4" /> : <EyeSlashIcon className="size-4" />}
                </IconButton>
                <IconButton
                    label="Collapse folders"
                    disabled={!root}
                    onClick={() => files.collapseAll(root)}
                    className="size-7"
                >
                    <CollapseAllIcon className="size-4" />
                </IconButton>
                <IconButton
                    label="Refresh"
                    disabled={!root}
                    onClick={() => {
                        void refreshFiles(root, { force: true, ignored: showIgnored });
                        void refreshGitStatus(root);
                        if (textQuery.text) void searchText(root, textQuery);
                    }}
                    className="size-7"
                >
                    <ArrowClockwiseIcon className="size-4" />
                </IconButton>
            </div>
            <div className="shrink-0 p-2">
                <SearchField
                    ref={inputRef}
                    value={query}
                    onChange={(event) => files.setQuery(event.target.value)}
                    onKeyDown={onSearchKey}
                    disabled={!root}
                    placeholder={inText ? "Search in files" : "Search files"}
                    aria-label={inText ? "Search in files" : "Search files"}
                    className={cn(
                        textQuery.text &&
                            regex &&
                            text.error &&
                            !text.pending &&
                            "border-danger/60 hover:border-danger/60 focus-within:border-danger/60 focus-within:hover:border-danger/60"
                    )}
                >
                    {query && <SearchField.Clear label="Clear search" onClick={() => files.setQuery("")} />}
                    {inText && <SearchToggles value={{ caseSensitive, wholeWord, regex }} onToggle={files.toggleOption} />}
                </SearchField>
            </div>

            {!root ? (
                <Note>Pick a folder to see its files</Note>
            ) : textQuery.text ? (
                <TextResults
                    listRef={resultsRef}
                    root={root}
                    search={text}
                    git={git}
                    highlighted={highlighted}
                    onHighlight={setHighlighted}
                    onRename={startRename}
                    onDelete={setDeleting}
                />
            ) : holdLoading("files") || !entries ? (
                <RowsSkeleton label="Listing files" />
            ) : entries.length === 0 ? (
                <Note>No files</Note>
            ) : searching ? (
                <SearchResults
                    listRef={resultsRef}
                    root={root}
                    query={query.trim()}
                    results={results}
                    git={git}
                    highlighted={highlighted}
                    onHighlight={setHighlighted}
                    onPick={pickResult}
                    onRename={startRename}
                    onDelete={setDeleting}
                />
            ) : (
                <FileTree
                    root={root}
                    entries={entries}
                    git={git}
                    renaming={renaming}
                    onRename={startRename}
                    onRenameEnd={() => setRenaming(null)}
                    onDelete={setDeleting}
                />
            )}
            <DeleteEntryDialog root={root} entry={deleting} onClose={() => setDeleting(null)} />
        </>
    );
}

/** Asks before `entry` goes to the trash. Closed while null. */
function DeleteEntryDialog({
    root,
    entry,
    onClose
}: {
    root: string;
    entry: WorkspaceEntry | null;
    onClose: () => void;
}) {
    const shown = useLastNonNull(entry);
    return (
        <ConfirmDialog
            open={entry !== null}
            title={shown?.dir ? "Delete folder?" : "Delete file?"}
            confirmLabel="Move to trash"
            onConfirm={async () => {
                if (shown) await trashEntry(root, shown);
            }}
            onClose={onClose}
        >
            <p>
                <span className="font-medium break-all text-text">{shown ? nameOf(shown.path) : ""}</span>
                {shown?.dir ? " and everything in it" : ""} will be moved to the trash.
            </p>
        </ConfirmDialog>
    );
}
