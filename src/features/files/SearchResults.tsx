import { Fragment, useState, type RefObject } from "react";
import type { TextMatch, WorkspaceEntry } from "@/proto";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { fuzzyPositions } from "@/lib/fuzzy";
import { ContextMenu, FileIcon } from "@/ui";
import { EntryMenu, FolderCaret, GitBadge, Note, RowsSkeleton } from "./EntryParts";
import { MARK_TEXT, rowClass, type GitMarks } from "./rows";
import { files, useFilesStore } from "./store";
import type { useTextSearch } from "./textSearch";
import { nameOf, parentOf } from "./tree";

/** The best matches for the search, each with its folder; the query's letters in the name stand out. */
export function SearchResults({
    listRef,
    root,
    query,
    results,
    git,
    highlighted,
    onHighlight,
    onPick,
    onRename,
    onDelete
}: {
    listRef: RefObject<HTMLDivElement | null>;
    root: string;
    query: string;
    results: WorkspaceEntry[];
    git: GitMarks;
    highlighted: number;
    onHighlight: (index: number) => void;
    onPick: (entry: WorkspaceEntry) => void;
    onRename: (entry: WorkspaceEntry) => void;
    onDelete: (entry: WorkspaceEntry) => void;
}) {
    const selected = useFilesStore((s) => s.selected[root]);
    if (results.length === 0) return <Note>No matching files</Note>;
    return (
        <div
            ref={listRef}
            role="listbox"
            aria-label="Matching files"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
        >
            {results.map((entry, index) => {
                const name = nameOf(entry.path);
                const folder = parentOf(entry.path);
                const mark = git.marks.get(entry.path);
                return (
                    <ContextMenu key={entry.path}>
                        <ContextMenu.Trigger
                            role="option"
                            aria-selected={index === highlighted}
                            data-index={index}
                            onMouseMove={() => onHighlight(index)}
                            onClick={() => onPick(entry)}
                            className={cn(
                                rowClass(entry.path === selected || index === highlighted),
                                "pl-2"
                            )}
                        >
                            <FileIcon
                                name={name}
                                folder={entry.dir}
                                className={cn("size-3.5", entry.ignored && "opacity-50")}
                            />
                            <span
                                className={cn(
                                    "max-w-[70%] shrink-0 truncate",
                                    entry.ignored && "opacity-50",
                                    mark && MARK_TEXT[mark]
                                )}
                            >
                                <Highlighted text={name} query={query} />
                                {entry.dir && "/"}
                            </span>
                            {folder && <span className="min-w-0 truncate text-xs text-muted">{folder}</span>}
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
 * What the text search found: each file, then its matching lines with the
 * match marked; a click on a line opens the file there, one on a file folds
 * its lines away.
 */
export function TextResults({
    listRef,
    root,
    search,
    git,
    highlighted,
    onHighlight,
    onRename,
    onDelete
}: {
    listRef: RefObject<HTMLDivElement | null>;
    root: string;
    search: ReturnType<typeof useTextSearch>;
    git: GitMarks;
    /** Among the lines shown, top to bottom. */
    highlighted: number;
    onHighlight: (index: number) => void;
    onRename: (entry: WorkspaceEntry) => void;
    onDelete: (entry: WorkspaceEntry) => void;
}) {
    const { pending, result, error } = search;
    /** The files whose lines are folded away, by path. */
    const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
    if (error && !pending && !holdLoading("files")) return <Note>{error}</Note>;
    if (holdLoading("files") || !result || (pending && result.files.length === 0)) {
        return <RowsSkeleton label="Searching" flat />;
    }
    if (result.files.length === 0) return <Note>No results</Note>;

    const toggle = (path: string) =>
        setFolded((was) => {
            const next = new Set(was);
            if (!next.delete(path)) next.add(path);
            return next;
        });
    const count = result.files.reduce((sum, file) => sum + file.matches.length, 0);
    const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
    // Each file's first line among the lines shown.
    const starts: number[] = [];
    let lines = 0;
    for (const file of result.files) {
        starts.push(lines);
        if (!folded.has(file.path)) lines += file.matches.length;
    }

    return (
        <div
            ref={listRef}
            role="tree"
            aria-label="Matches"
            className={cn(
                "min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 transition-opacity",
                pending && "opacity-60"
            )}
        >
            <div className="px-1.5 pb-1 text-[11px] text-muted tabular-nums">
                {result.truncated
                    ? `The first ${plural(count, "result")}; there are more`
                    : `${plural(count, "result")} in ${plural(result.files.length, "file")}`}
            </div>
            {result.files.map((file, at) => {
                const name = nameOf(file.path);
                const folder = parentOf(file.path);
                const mark = git.marks.get(file.path);
                const open = !folded.has(file.path);
                return (
                    <Fragment key={file.path}>
                        <ContextMenu>
                            <ContextMenu.Trigger
                                role="treeitem"
                                aria-level={1}
                                aria-expanded={open}
                                onClick={() => toggle(file.path)}
                                className={cn(rowClass(false), "pl-1.5")}
                            >
                                <FolderCaret open={open} />
                                <FileIcon name={name} className="size-3.5" />
                                <span className={cn("max-w-[70%] shrink-0 truncate", mark && MARK_TEXT[mark])}>
                                    {name}
                                </span>
                                {folder && <span className="min-w-0 truncate text-xs text-muted">{folder}</span>}
                                <span className="ml-auto shrink-0 pl-1 text-[11px] text-muted tabular-nums">
                                    {file.matches.length}
                                </span>
                            </ContextMenu.Trigger>
                            <EntryMenu
                                root={root}
                                entry={{ path: file.path, dir: false, ignored: false }}
                                onRename={onRename}
                                onDelete={onDelete}
                            />
                        </ContextMenu>
                        {open &&
                            file.matches.map((match, i) => {
                                const index = starts[at]! + i;
                                return (
                                    <div
                                        key={`${match.line}:${match.column}`}
                                        role="treeitem"
                                        aria-level={2}
                                        aria-selected={index === highlighted}
                                        data-index={index}
                                        title={`Line ${match.line}`}
                                        onMouseMove={() => onHighlight(index)}
                                        onClick={() => files.open(root, file.path, match)}
                                        className={cn(rowClass(index === highlighted), "pl-6 font-mono text-xs text-muted aria-selected:text-text")}
                                    >
                                        <MatchLine match={match} />
                                    </div>
                                );
                            })}
                    </Fragment>
                );
            })}
        </div>
    );
}

/** A matching line as far as its preview goes, the match marked. */
function MatchLine({ match }: { match: TextMatch }) {
    const { preview, previewStart: from } = match;
    const to = from + match.previewLength;
    return (
        <span className="min-w-0 truncate whitespace-pre">
            {preview.slice(0, from)}
            <span className="rounded-xs bg-warning/25 text-text">{preview.slice(from, to)}</span>
            {preview.slice(to)}
        </span>
    );
}

/** `text` with the letters `query` matched in it emphasized. */
function Highlighted({ text, query }: { text: string; query: string }) {
    const positions = fuzzyPositions(query, text);
    if (!positions) return text;
    const hits = new Set(positions);
    return text.split("").map((char, i) =>
        hits.has(i) ? (
            <span key={i} className="font-medium text-accent">
                {char}
            </span>
        ) : (
            char
        )
    );
}
