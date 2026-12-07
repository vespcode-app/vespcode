import type { ReactNode } from "react";
import type { FileDiffMetadata } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { ArrowUUpLeftIcon, ArrowSquareOutIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useDiffOptions } from "@/features/chat/transcript/useDiffOptions";
import { openFileTab } from "@/features/editor/open";
import { useSettingsStore } from "@/features/settings/store";
import { cn } from "@/lib/cn";
import { splitPath } from "@/lib/paths";
import { FileIcon, IconButton, Skeleton, Tooltip } from "@/ui";
import type { Changed } from "./patchFiles";

/*
 * A patch shown a file at a time, as the changes and commit tabs show it:
 * a frame per file, a sticky header (a press collapses it) over its diff.
 */

/** The list the frames sit in (a `Virtualizer`'s content, or the skeleton). */
export const diffListClassName = "flex flex-col gap-3 p-3";

/** A file's frame. `overflow-clip` rounds its diff without breaking the sticky header. */
const frameClassName = "overflow-clip rounded-lg border border-border/80";

export function LineCounts({ additions, deletions }: { additions: number; deletions: number }) {
    return (
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
            {additions > 0 && <span className="text-success">+{additions}</span>}
            {deletions > 0 && <span className="text-danger">−{deletions}</span>}
        </span>
    );
}

const STATUS: Partial<Record<FileDiffMetadata["type"], { label: string; className: string }>> = {
    new: { label: "Added", className: "text-success" },
    deleted: { label: "Deleted", className: "text-danger" },
    "rename-pure": { label: "Renamed", className: "text-info" },
    "rename-changed": { label: "Renamed", className: "text-info" }
};

/** One file: a sticky header (a press collapses it) over its diff. Given `onRevert`, the header offers to undo the file's changes. */
export function FileSection({
    file,
    root,
    collapsed,
    onToggle,
    onRevert
}: {
    file: Changed;
    root: string;
    collapsed: boolean;
    onToggle: () => void;
    onRevert?: () => void;
}) {
    const style = useSettingsStore((s) => s.settings.diffs.style);
    const options = useDiffOptions(true, { style, background: "bg" });
    const { diff } = file;
    const { folder, name } = splitPath(diff.name);
    const status = STATUS[diff.type];
    const empty = diff.hunks.length === 0;

    return (
        <section className={frameClassName}>
            <div
                role="button"
                tabIndex={0}
                aria-expanded={!collapsed}
                onClick={onToggle}
                onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onToggle();
                }}
                className={cn(
                    "group/file sticky top-0 z-10 flex h-9 cursor-default items-center gap-1.5 bg-bg pr-1.5 pl-2.5",
                    "outline-none transition-colors duration-150",
                    // Opaque, as the diff scrolls under the header.
                    "hover:bg-[color-mix(in_srgb,var(--color-hover)_60%,var(--color-bg))]",
                    "focus-visible:bg-[color-mix(in_srgb,var(--color-hover)_60%,var(--color-bg))]",
                    !collapsed && "border-b border-border/80"
                )}
            >
                <CaretRightIcon
                    className={cn("size-3 shrink-0 text-muted transition-transform duration-150", !collapsed && "rotate-90")}
                />
                <FileIcon name={name} className="size-3.5" />
                <Tooltip disableHoverablePopup>
                    <Tooltip.Trigger
                        delay={600}
                        render={
                            <div className="flex min-w-0 flex-1 items-baseline">
                                {folder && <span className="min-w-0 truncate text-xs text-muted">{folder}</span>}
                                <span className="shrink-0 text-[13px] text-text">{name}</span>
                            </div>
                        }
                    />
                    <Tooltip.Content side="bottom">
                        {diff.prevName ? `${diff.prevName} → ${diff.name}` : diff.name}
                    </Tooltip.Content>
                </Tooltip>
                {status && <span className={cn("shrink-0 text-[11px]", status.className)}>{status.label}</span>}
                <LineCounts additions={file.additions} deletions={file.deletions} />
                {onRevert && (
                    <IconButton
                        label="Undo this file's changes"
                        onClick={(event) => {
                            event.stopPropagation();
                            onRevert();
                        }}
                        className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
                    >
                        <ArrowUUpLeftIcon className="size-3.5" />
                    </IconButton>
                )}
                {diff.type !== "deleted" && (
                    <IconButton
                        label="Open file"
                        onClick={(event) => {
                            event.stopPropagation();
                            openFileTab(root, diff.name);
                        }}
                        className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
                    >
                        <ArrowSquareOutIcon className="size-3.5" />
                    </IconButton>
                )}
            </div>
            {!collapsed &&
                (empty ? (
                    <p className="px-3 py-2.5 text-[13px] text-muted">
                        {diff.type === "rename-pure"
                            ? `Renamed from ${diff.prevName ?? "another path"}, unchanged.`
                            : "A binary file, or only its mode changed."}
                    </p>
                ) : (
                    <FileDiff fileDiff={diff} options={options} />
                ))}
        </section>
    );
}

/** Each placeholder file's lines, as widths (%). */
const SKELETON_FILES = [
    [46, 68, 34, 72, 55, 28, 61],
    [58, 37, 66, 44],
    [40, 63, 51, 30, 70]
];

/** A patch still being read: a few files' headers over lines; `children` (a commit's header) lead. */
export function DiffSkeleton({ label, children }: { label: string; children?: ReactNode }) {
    return (
        <Skeleton.Group label={label} className={cn("min-h-0 flex-1 overflow-hidden", diffListClassName)}>
            {children}
            {SKELETON_FILES.map((lines, at) => (
                <section key={at} className={cn("shrink-0", frameClassName)}>
                    <div className="flex h-9 items-center gap-1.5 border-b border-border/80 pr-3 pl-2.5">
                        <Skeleton className="size-3 rounded-sm" />
                        <Skeleton className="size-3.5 rounded-sm" />
                        <Skeleton className="h-3 rounded-sm" style={{ width: [128, 196, 152][at % 3] }} />
                        <Skeleton className="ml-auto h-3 w-10 rounded-sm" />
                    </div>
                    <div className="flex flex-col gap-2 px-3 py-2.5">
                        {lines.map((width, line) => (
                            <div key={line} className="flex items-center gap-3">
                                <Skeleton className="h-3 w-5 rounded-sm" />
                                <Skeleton className="h-3 rounded-sm" style={{ width: `${width}%` }} />
                            </div>
                        ))}
                    </div>
                </section>
            ))}
        </Skeleton.Group>
    );
}

export function Centered({ children }: { children: ReactNode }) {
    return <div className="flex min-h-0 flex-1 items-center justify-center text-muted">{children}</div>;
}

export function Notice({ icon, children }: { icon: ReactNode; children: ReactNode }) {
    return (
        <Centered>
            <div className="flex max-w-64 flex-col items-center gap-2 px-4 text-center text-[13px]">
                <span className="text-muted">{icon}</span>
                <span>{children}</span>
            </div>
        </Centered>
    );
}
