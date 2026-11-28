import { useRef } from "react";
import { AtIcon, CaretRightIcon, CopyIcon, CopySimpleIcon, PencilSimpleIcon, TrashIcon } from "@phosphor-icons/react";
import type { WorkspaceEntry } from "@/proto";
import { cn } from "@/lib/cn";
import { ContextMenu } from "@/ui";
import { addToChat, copyPath } from "./actions";
import { MARK_DOT, MARK_TEXT, STATE_LETTER, type GitMarks } from "./rows";

/** The pieces the file panel's tree and search results share. */

export function Note({ children }: { children: string }) {
    return <div className="px-4 py-6 text-center text-xs text-muted">{children}</div>;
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
    // The composer or the name's field takes the caret; the closing menu mustn't take it back.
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
