import { useMemo, useState, type ReactNode } from "react";
import { Virtualizer } from "@pierre/diffs/react";
import { ArrowClockwiseIcon, ArrowUUpLeftIcon, GitDiffIcon, WarningIcon } from "@phosphor-icons/react";
import { useWorking } from "@/features/chats/store";
import { useTranscript } from "@/features/chat/store";
import { closeTabOnShortcut } from "@/features/panel-tabs/keys";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { CollapseAllIcon, IconButton, Tooltip } from "@/ui";
import { diffListClassName, DiffSkeleton, FileSection, Notice } from "./DiffFiles";
import { LineCounts } from "./LineCounts";
import { lineTotals, parsePatch, useCollapsedFiles, type Changed } from "./patchFiles";
import { RevertTurnDialog } from "./RevertTurnDialog";
import { useTurnChanges, type RevertRequest } from "./turn";
import { useChanges, type ChangesState } from "./useChanges";

/**
 * A diff tab, a file at a time: the uncommitted changes in `cwd`'s checkout,
 * or with `chatId` what a turn of that chat changed there: the one
 * `messageId` replies in, else the latest, which can be undone (all of it, or
 * a file).
 */
export function ChangesTab({
    id,
    cwd,
    chatId,
    messageId
}: {
    id: string;
    cwd: string;
    chatId?: string;
    messageId?: string;
}) {
    if (!chatId) return <UncommittedTab id={id} cwd={cwd} />;
    if (messageId) return <EarlierTurnTab id={id} chatId={chatId} messageId={messageId} />;
    return <LastTurnTab id={id} cwd={cwd} chatId={chatId} />;
}

function UncommittedTab({ id, cwd }: { id: string; cwd: string }) {
    return <ChangesView id={id} state={useChanges(cwd)} empty="No uncommitted changes" />;
}

function EarlierTurnTab({ id, chatId, messageId }: { id: string; chatId: string; messageId: string }) {
    return (
        <ChangesView
            id={id}
            state={useTurnChanges(chatId, messageId)}
            unrecorded="There's no checkpoint of this turn any more"
            empty="This turn changed no files"
        />
    );
}

function LastTurnTab({ id, cwd, chatId }: { id: string; cwd: string; chatId: string }) {
    const state = useTurnChanges(chatId);
    const working = useWorking(chatId);
    const undone = useTranscript(chatId).checkpoints.at(-1)?.undone;
    const [revert, setRevert] = useState<RevertRequest | null>(null);
    return (
        <>
            <ChangesView
                id={id}
                state={state}
                turn
                unrecorded="No turn recorded. What this chat's next prompt changes shows here"
                empty={working ? "This turn hasn't changed any files yet" : "The last turn changed no files"}
                // The agent's edits would land on top of a half-undone turn.
                onRevert={working || undone ? undefined : (files, whole) => setRevert({ chatId, cwd, files, whole })}
            />
            <RevertTurnDialog request={revert} onClose={() => setRevert(null)} />
        </>
    );
}

function ChangesView({
    id,
    state,
    turn = false,
    unrecorded = "Not in a git repository.",
    empty,
    onRevert
}: {
    id: string;
    state: ChangesState;
    /** The last turn's changes, which can be undone. */
    turn?: boolean;
    /** What to say when there are no changes to read at all. */
    unrecorded?: string;
    /** What to say when nothing changed. */
    empty: string;
    /** Undoes `files`: all of them (`whole`), or one. */
    onRevert?: (files: Changed[], whole: boolean) => void;
}) {
    const { changes, error, loading, refresh } = state;
    const patch = changes?.patch ?? "";
    const files = useMemo(() => parsePatch(patch), [patch]);
    const { isCollapsed, allCollapsed, toggle, toggleAll } = useCollapsedFiles(files);

    let body: ReactNode;
    if (holdLoading("changes") || (changes === undefined && !error)) {
        body = <DiffSkeleton label="Reading changes" />;
    } else if (error && changes === undefined) {
        body = <Notice icon={<WarningIcon className="size-5 text-warning" />}>{error}</Notice>;
    } else if (changes === null) {
        body = <Notice icon={<GitDiffIcon className="size-5" />}>{unrecorded}</Notice>;
    } else if (files.length === 0) {
        body = <Notice icon={<GitDiffIcon className="size-5" />}>{empty}</Notice>;
    } else {
        body = (
            <Virtualizer className="min-h-0 flex-1 overflow-y-auto" contentClassName={diffListClassName}>
                {files.map((file) => (
                    <FileSection
                        key={file.diff.name}
                        file={file}
                        root={changes!.root}
                        collapsed={isCollapsed(file.diff.name)}
                        onToggle={() => toggle(file.diff.name)}
                        onRevert={onRevert && (() => onRevert([file], false))}
                    />
                ))}
                {!!changes?.skipped && (
                    <p className="px-1 text-xs text-muted">
                        {changes.skipped} untracked {changes.skipped === 1 ? "file isn't" : "files aren't"} shown
                        (too many, or too big)
                    </p>
                )}
            </Virtualizer>
        );
    }

    return (
        <div
            // Focusable, so the close-tab shortcut closes this tab, not the chat's.
            tabIndex={-1}
            onKeyDown={(event) => closeTabOnShortcut(event, id)}
            className="flex min-h-0 flex-1 flex-col outline-none"
        >
            <Toolbar
                files={files}
                turn={turn}
                loading={loading}
                error={changes !== undefined ? error : null}
                allCollapsed={allCollapsed}
                onToggleAll={toggleAll}
                onRefresh={refresh}
                onRevert={turn ? onRevert && (() => onRevert(files, true)) : undefined}
            />
            {body}
        </div>
    );
}

function Toolbar({
    files,
    turn,
    loading,
    error,
    allCollapsed,
    onToggleAll,
    onRefresh,
    onRevert
}: {
    files: Changed[];
    turn: boolean;
    loading: boolean;
    /** A refresh that failed while older changes are still shown. */
    error: string | null;
    allCollapsed: boolean;
    onToggleAll: () => void;
    onRefresh: () => void;
    /** Undoes every file; a turn's tab without it has its undo off. */
    onRevert?: () => void;
}) {
    const { additions, deletions } = lineTotals(files);
    const count = `${files.length} ${files.length === 1 ? "file" : "files"} changed`;

    return (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/80 pr-2 pl-3">
            <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-[13px] font-medium text-text">
                    {files.length === 0 ? (turn ? "Last turn" : "Changes") : turn ? `${count} last turn` : count}
                </span>
                {files.length > 0 && <LineCounts additions={additions} deletions={deletions} />}
                {error && (
                    <Tooltip>
                        <Tooltip.Trigger render={<WarningIcon className="size-3.5 shrink-0 text-warning" />} />
                        <Tooltip.Content side="bottom">{error}</Tooltip.Content>
                    </Tooltip>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
                {turn && (
                    <IconButton
                        label="Undo the turn's changes"
                        disabled={!onRevert || files.length === 0}
                        onClick={onRevert}
                        className="size-7"
                    >
                        <ArrowUUpLeftIcon className="size-4" />
                    </IconButton>
                )}
                <IconButton
                    label={allCollapsed ? "Expand all" : "Collapse all"}
                    disabled={files.length === 0}
                    onClick={onToggleAll}
                    className="size-7"
                >
                    <CollapseAllIcon className="size-4" />
                </IconButton>
                <IconButton label="Refresh" onClick={onRefresh} className="size-7">
                    <ArrowClockwiseIcon className={cn("size-4", loading && "animate-spin")} />
                </IconButton>
            </div>
        </div>
    );
}
