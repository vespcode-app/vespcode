import type { GitFileState } from "@/proto";
import type { GitMark, GitStatus } from "@/features/git/status";
import { cn } from "@/lib/cn";

/** Indent per tree level, in px. */
export const TREE_INDENT = 14;

/** The file panel's rows: the tree's, and the searches'. */
export const rowClass = (selected: boolean) =>
    cn(
        "flex h-6.5 w-full cursor-pointer select-none items-center gap-1.5 rounded-md pr-1.5 text-[13px] text-text outline-none",
        "transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-muted/50",
        selected ? "bg-hover" : "hover:bg-hover/60"
    );

/** A changed entry's name, tinted by its mark. */
export const MARK_TEXT: Record<GitMark, string> = {
    modified: "text-warning",
    added: "text-success",
    conflict: "text-danger"
};

export const MARK_DOT: Record<GitMark, string> = {
    modified: "bg-warning",
    added: "bg-success",
    conflict: "bg-danger"
};

/** A changed file's letter at the row's end, and what it stands for. */
export const STATE_LETTER: Record<GitFileState, [letter: string, label: string]> = {
    modified: ["M", "Modified"],
    added: ["A", "Added"],
    untracked: ["U", "Untracked"],
    renamed: ["R", "Renamed"],
    deleted: ["D", "Deleted"],
    conflict: ["!", "Conflict"]
};

/** A folder's uncommitted files and the marks they give the rows. */
export type GitMarks = { status: GitStatus | null | undefined; marks: ReadonlyMap<string, GitMark> };
