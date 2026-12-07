import { useEffect, useRef } from "react";
import {
    ArrowClockwiseIcon,
    ArrowDownIcon,
    ArrowUpIcon,
    CloudArrowDownIcon,
    GitBranchIcon,
    GitForkIcon,
    MagnifyingGlassIcon,
    WarningIcon
} from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { DotMatrixSpinner, IconButton, SearchField, Tooltip } from "@/ui";
import type { HistoryEntry } from "./store";

/** The history tab's head: the branch, how many commits (or matches), how it stands against its upstream, and the tab's actions. */
export function HistoryToolbar({
    branch,
    count,
    searching,
    entry,
    tipsOnly,
    searchOpen,
    ready,
    onSearch,
    onTipsOnly,
    onFetch,
    onRefresh
}: {
    branch: string | undefined;
    count: number | undefined;
    searching: boolean;
    entry: HistoryEntry;
    tipsOnly: boolean;
    searchOpen: boolean;
    ready: boolean;
    onSearch: () => void;
    onTipsOnly: () => void;
    onFetch: () => void;
    onRefresh: () => void;
}) {
    const comparison = entry.data?.comparison;
    const diverged = comparison && (comparison.ahead > 0 || comparison.behind > 0);
    const pressed = "size-7 aria-pressed:bg-hover aria-pressed:text-text";

    return (
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border/80 pr-2 pl-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
                {branch && (
                    <span className="flex min-w-0 items-center gap-1.5">
                        <GitBranchIcon className="size-3.5 shrink-0 text-muted" />
                        <span className="truncate text-[13px] font-medium text-text">{branch}</span>
                    </span>
                )}
                {count !== undefined && (
                    <span className="shrink-0 whitespace-nowrap text-muted tabular-nums">
                        {count.toLocaleString()} {searching ? (count === 1 ? "match" : "matches") : count === 1 ? "commit" : "commits"}
                    </span>
                )}
                {diverged && !searching && (
                    <Tooltip>
                        <Tooltip.Trigger
                            render={
                                // Extra detail: gone before it crowds the buttons.
                                <span className="hidden shrink-0 items-center gap-1.5 text-[11px] tabular-nums @[24rem]:flex">
                                    {comparison.ahead > 0 && (
                                        <span className="flex items-center gap-0.5 text-success">
                                            <ArrowUpIcon className="size-3" />
                                            {comparison.ahead}
                                        </span>
                                    )}
                                    {comparison.behind > 0 && (
                                        <span className="flex items-center gap-0.5 text-warning">
                                            <ArrowDownIcon className="size-3" />
                                            {comparison.behind}
                                        </span>
                                    )}
                                </span>
                            }
                        />
                        <Tooltip.Content side="bottom">
                            {comparison.ahead} ahead, {comparison.behind} behind {comparison.base}
                        </Tooltip.Content>
                    </Tooltip>
                )}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
                <IconButton
                    label="Search commits"
                    shortcut="Mod+F"
                    disabled={!ready}
                    aria-pressed={searchOpen}
                    onClick={onSearch}
                    className={pressed}
                >
                    <MagnifyingGlassIcon className="size-4" />
                </IconButton>
                <IconButton
                    label={tipsOnly ? "Show every commit" : "Show only branch tips"}
                    disabled={!ready}
                    aria-pressed={tipsOnly}
                    onClick={onTipsOnly}
                    className={pressed}
                >
                    <GitForkIcon className="size-4" />
                </IconButton>
                <IconButton
                    label={entry.fetching ? "Fetching…" : "Fetch from every remote"}
                    disabled={!ready || entry.fetching}
                    onClick={onFetch}
                    className="size-7"
                >
                    {entry.fetching ? (
                        <DotMatrixSpinner className="size-3.5" label="Fetching" />
                    ) : (
                        <CloudArrowDownIcon className="size-4" />
                    )}
                </IconButton>
                <IconButton label="Refresh" onClick={onRefresh} className="size-7">
                    <ArrowClockwiseIcon className={cn("size-4", entry.loading && "animate-spin")} />
                </IconButton>
            </div>
        </div>
    );
}

/** The search over every commit: subjects and hashes, by each word's letters in order. */
export function HistorySearchRow({
    query,
    loading,
    error,
    onChange,
    onClose
}: {
    query: string;
    loading: boolean;
    /** The whole history's search failed; the loaded rows' matches still show. */
    error: string | undefined;
    onChange: (query: string) => void;
    onClose: () => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => input.current?.focus(), []);

    return (
        <div className="shrink-0 border-b border-border/80 p-2">
            <SearchField
                ref={input}
                data-history-search
                value={query}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    if (event.key !== "Escape") return;
                    event.preventDefault();
                    onClose();
                }}
                placeholder="Search messages and hashes"
                aria-label="Search commits"
            >
                {loading && <DotMatrixSpinner className="size-3" label="Searching" />}
                {error && (
                    <Tooltip>
                        <Tooltip.Trigger render={<WarningIcon className="size-3.5 shrink-0 text-warning" />} />
                        <Tooltip.Content side="bottom">Only loaded commits were searched: {error}</Tooltip.Content>
                    </Tooltip>
                )}
                <SearchField.Clear label="Close search" onClick={onClose} />
            </SearchField>
        </div>
    );
}
