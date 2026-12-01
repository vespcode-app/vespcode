import { useRef } from "react";
import {
    AtIcon,
    CaretRightIcon,
    CopyIcon,
    CopySimpleIcon,
    PencilSimpleIcon,
    TerminalWindowIcon,
    TrashIcon
} from "@phosphor-icons/react";
import type { WorkspaceEntry } from "@/proto";
import { cn } from "@/lib/cn";
import { ContextMenu, Skeleton } from "@/ui";
import { addToChat, copyPath, openInTerminal } from "./actions";
import { MARK_DOT, MARK_TEXT, STATE_LETTER, type GitMarks } from "./rows";

/** The pieces the file panel's tree and search results share. */

export function Note({ children }: { children: string }) {
    return <div className="px-4 py-6 text-center text-xs text-muted">{children}</div>;
}

/** The placeholder rows: each one's depth and name width (px). */
const SKELETON_ROWS: [depth: number, width: number][] = [
    [0, 64], [1, 92], [1, 118], [2, 76], [2, 104], [1, 58], [0, 48], [1, 86], [1, 132], [0, 96], [0, 72], [0, 110], [0, 54]
];

/** A listing or a search still being read: rows as the tree's, an icon and a name each. */
export function RowsSkeleton({ label, flat = false }: { label: string; flat?: boolean }) {
    return (
        <Skeleton.Group label={label} className="min-h-0 flex-1 overflow-hidden px-2 pt-1 pb-2">
            {SKELETON_ROWS.map(([depth, width], at) => (
                <div
                    key={at}
                    className="flex h-6 items-center gap-1.5 pr-2"
                    style={{ paddingLeft: 6 + (flat ? 0 : depth * 12) }}
                >
                    <span className="size-2.5 shrink-0" />
                    <Skeleton className="size-3.5 rounded-sm" />
                    <Skeleton className="h-3 rounded-sm" style={{ width }} />
                </div>
            ))}
        </Skeleton.Group>
    );
}

/** A folder's caret, turned while it's open. */
export function FolderCaret({ open }: { open: boolean }) {
    return (
        <CaretRightIcon
            weight="bold"
            className={cn("size-2.5 shrink-0 text-muted transition-transform duration-100", open && "rotate-90")}
        />
    );
}

/** The end of a changed row: a file's letter, or a dot for a folder with changes inside. */
export function GitBadge({ entry, git }: { entry: WorkspaceEntry; git: GitMarks }) {
    const mark = git.marks.get(entry.path);
    if (!mark) return null;
    const state = entry.dir ? undefined : git.status?.[entry.path];
    if (!state) {
        return (
            <span
                title="Contains changes"
                className={cn("mr-[3px] ml-auto size-1.5 shrink-0 rounded-full opacity-80", MARK_DOT[mark])}
            />
        );
    }
    const [letter, label] = STATE_LETTER[state];
    return (
        <span
            title={label}
            className={cn("ml-auto w-3 shrink-0 text-center text-[10px] font-medium", MARK_TEXT[mark])}
        >
            {letter}
        </span>
    );
}

/** An entry's right-click menu. */
export function EntryMenu({
    root,
    entry,
    onRename,
    onDelete
}: {
    root: string;
    entry: WorkspaceEntry;
    onRename: (entry: WorkspaceEntry) => void;
    onDelete: (entry: WorkspaceEntry) => void;
}) {
    // The composer, the terminal or the name's field takes the caret; the closing menu mustn't take it back.
    const keepFocus = useRef(false);
    const finalFocus = () => {
        const keep = keepFocus.current;
        keepFocus.current = false;
        return !keep;
    };
    return (
        <ContextMenu.Content finalFocus={finalFocus} className="w-52 min-w-0">
            <ContextMenu.Item
                onClick={() => {
                    keepFocus.current = true;
                    addToChat(entry);
                }}
            >
                <AtIcon />
                Add to chat
            </ContextMenu.Item>
            {entry.dir && (
                <ContextMenu.Item
                    onClick={() => {
                        keepFocus.current = true;
                        openInTerminal(root, entry.path);
                    }}
                >
                    <TerminalWindowIcon />
                    Open in terminal
                </ContextMenu.Item>
            )}
            <ContextMenu.Separator />
            <ContextMenu.Item onClick={() => copyPath(root, entry.path)}>
                <CopyIcon />
                Copy path
            </ContextMenu.Item>
            <ContextMenu.Item onClick={() => copyPath(root, entry.path, true)}>
                <CopySimpleIcon />
                Copy relative path
            </ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item
                onClick={() => {
                    keepFocus.current = true;
                    onRename(entry);
                }}
            >
                <PencilSimpleIcon />
                Rename
                <ContextMenu.Shortcut>F2</ContextMenu.Shortcut>
            </ContextMenu.Item>
            <ContextMenu.Item variant="destructive" onClick={() => onDelete(entry)}>
                <TrashIcon />
                Delete…
                <ContextMenu.Shortcut>Del</ContextMenu.Shortcut>
            </ContextMenu.Item>
        </ContextMenu.Content>
    );
}
