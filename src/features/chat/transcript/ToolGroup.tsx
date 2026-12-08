import { memo, use, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { parseDiffFromFile } from "@pierre/diffs";
import {
    ArrowSquareOutIcon,
    BinocularsIcon,
    CaretRightIcon,
    CheckIcon,
    CopyIcon,
    FileIcon as FileGlyph,
    MagnifyingGlassIcon,
    PencilSimpleIcon,
    TerminalWindowIcon,
    TerminalIcon
} from "@phosphor-icons/react";
import type { JsonValue } from "@/proto/serde_json/JsonValue";
import { cn } from "@/lib/cn";
import { useCopy } from "@/lib/clipboard";
import { baseName } from "@/lib/paths";
import { formatElapsed, useNow } from "@/lib/time";
import { openLink } from "@/features/browser/open";
import { useChatsStore } from "@/features/chats/store";
import { openFileTab } from "@/features/editor/open";
import { useSettingsStore } from "@/features/settings";
import { openTerminal } from "@/features/terminal";
import { FileIcon, IconButton } from "@/ui";
import { ChatCwd } from "./context";
import { DiffView, FileView, type FileChange, type FileRead } from "./DiffView";
import { toFileRead } from "./fileRead";
import { fullPath, resolveFileRef } from "./filePaths";
import { Markdown } from "./Markdown";
import { SearchResults } from "./SearchResults";
import { Shown } from "./Shown";
import { ThoughtIcon } from "./ThoughtIcon";
import { TodoList } from "./TodoList";
import {
    blockClassName,
    describedTargetClassName,
    descriptionClassName,
    lineBodyClassName,
    lineClassName,
    lineEndClassName,
    noteClassName,
    panelTransition,
    softTargetClassName,
    targetClassName,
    verbClassName
} from "./line";
import {
    chatIdOf,
    commandCounts,
    editedFiles,
    exploredSummary,
    failureOf,
    foundIn,
    iconOf,
    isDenied,
    isFold,
    isRun,
    isRunning,
    isSecretRequest,
    isOwnServer,
    itemKey,
    latestOf,
    lineContent,
    partsOf,
    pathOf,
    readRange,
    runHits,
    searchTarget,
    shortPath,
    skillOf,
    thoughtPreview,
    toolSearch,
    withFolds,
    type FoldItem,
    type GroupItem,
    type ToolIcon,
    type ToolPart
} from "./tools";

/** Output past this many lines folds into a "N more lines" row. */
const MAX_LINES = 24;

/**
 * A run of consecutive tool calls and thoughts, a line each: a small muted
 * icon, the verb, what it acted on. Neighbours of a kind (reads, changes,
 * searches) share one line. Nothing folds them away while the turn runs; a
 * finished turn folds its work as a whole (`AssistantMessage`).
 */
/** A group's line; one whose item is unchanged skips rendering as the group grows. */
const Item = memo(ItemLine);

export const ToolGroup = memo(function ToolGroup({ items, streaming }: { items: GroupItem[]; streaming: boolean }) {
    return (
        <div className="flex flex-col">
            {withFolds(items).map((item) =>
                // A run keeps its first call's key, so the row stays put (and keeps its fold) as it grows.
                isFold(item) ? (
                    <Fold key={itemKey(item)} fold={item} streaming={streaming} />
                ) : (
                    <Item key={itemKey(item)} item={item} streaming={streaming} />
                )
            )}
        </div>
    );
});

/**
 * Back-to-back lines of a kind as one, opening onto them: those that only
 * looked around ("Explored 4 files, 2 searches"), or commands ("Ran 3
 * commands", with how many failed or were turned down at its end).
 */
function Fold({ fold, streaming }: { fold: FoldItem; streaming: boolean }) {
    const { kind, items } = fold;
    const startOpen = useSettingsStore((s) => s.settings.chat.toolOutputExpanded);
    const [open, setOpen] = useState(startOpen);
    const running = items.some((item) => partsOf(item).some((p) => isRunning(p, streaming)));
    let label: string;
    let summary: string;
    let end: ReactNode = null;
    if (kind === "explored") {
        label = running ? "Exploring" : "Explored";
        summary = exploredSummary(items);
    } else {
        const { ran, failed, denied } = commandCounts(items);
        label = running ? "Running" : "Ran";
        summary = `${ran} commands`;
        end = (
            <span className={lineEndClassName}>
                {failed > 0 && <span className="shrink-0 text-xs text-danger">{failed} failed</span>}
                {denied > 0 && <span className={noteClassName}>{denied} denied</span>}
            </span>
        );
    }
    return (
        <Collapsible.Root open={open} onOpenChange={setOpen}>
            <Collapsible.Trigger className={cn(lineClassName, "cursor-pointer")}>
                <LineIcon icon={kind === "explored" ? BinocularsIcon : TerminalWindowIcon} open={open} />
                <span className={cn(verbClassName, running && "shimmer")}>{label}</span>
                <span className={softTargetClassName}>{summary}</span>
                {end}
            </Collapsible.Trigger>
            <Collapsible.Panel className={panelTransition}>
                <div className={cn(lineBodyClassName, "flex flex-col pb-1")}>
                    {items.map((item) => (
                        <Item key={itemKey(item)} item={item} streaming={streaming} />
                    ))}
                </div>
            </Collapsible.Panel>
        </Collapsible.Root>
    );
}

/**
 * A line's icon, muted. A failure shows only as the red "failed" at the
 * line's end, so a failed probe doesn't turn the whole line red. On a line
 * that opens, a caret takes the icon's place on hover and while it's open:
 * always in the same spot, however long the line.
 */
function LineIcon({ icon: Icon, open }: { icon: ToolIcon; open?: boolean }) {
    if (open === undefined) return <Icon className="size-4 shrink-0 text-muted" />;
    return (
        <span className="relative size-4 shrink-0">
            <Icon
                className={cn(
                    "size-4 text-muted transition-opacity duration-150 group-hover/item:opacity-0",
                    open && "opacity-0"
                )}
            />
            <CaretRightIcon
                className={cn(
                    "absolute inset-0 m-auto size-3.5 text-muted opacity-0 transition-[opacity,transform] duration-150 group-hover/item:opacity-100",
                    open && "rotate-90 opacity-100"
                )}
            />
        </span>
    );
}

/**
 * A file on a line, in the code font: its path in the chat's folder when
 * it's the line's one file (`full`), else just its name.
 */
function FileName({ path, full = false }: { path: string; full?: boolean }) {
    const cwd = use(ChatCwd);
    return (
        <span className="flex min-w-0 items-center gap-1.5">
            <FileIcon name={path} className="size-4" />
            <span className={targetClassName}>
                {full ? shortPath(path, cwd).replace(/\\/g, "/") : baseName(path)}
            </span>
        </span>
    );
}

/** `+12 −3`, in the line's smaller type. */
function Counts({ added, removed }: { added: number; removed: number }) {
    if (!added && !removed) return null;
    return (
        <span className="shrink-0 text-xs tabular-nums">
            {added > 0 && <span className="text-success">+{added}</span>}
            {added > 0 && removed > 0 && " "}
            {removed > 0 && <span className="text-danger">−{removed}</span>}
        </span>
    );
}

/** Room kept for the "+N" chip when not everything fits: its width and the gap before it. */
const MORE_ROOM = 40;

/**
 * A run's files side by side, as many as fit whole, then "+N" for the rest
 * (the open run lists them all). An unseen copy of the whole row is measured
 * to know how many fit, so the shown one never cuts a file in half.
 */
function FittedFiles({ entries }: { entries: { key: string; node: ReactNode }[] }) {
    const box = useRef<HTMLSpanElement>(null);
    const mirror = useRef<HTMLSpanElement>(null);
    const [fit, setFit] = useState(entries.length);
    useLayoutEffect(() => {
        const measure = () => {
            const room = box.current?.clientWidth ?? 0;
            const kids = Array.from(mirror.current?.children ?? []) as HTMLElement[];
            const right = (i: number) => kids[i]!.offsetLeft + kids[i]!.offsetWidth;
            let n = kids.length;
            if (n && right(n - 1) > room) {
                n--;
                // At least one, cut short if need be.
                while (n > 1 && right(n - 1) + MORE_ROOM > room) n--;
            }
            setFit(n);
        };
        measure();
        const observer = new ResizeObserver(measure);
        if (box.current) observer.observe(box.current);
        if (mirror.current) observer.observe(mirror.current);
        return () => observer.disconnect();
    }, [entries.length]);
    const hidden = entries.length - Math.min(fit, entries.length);
    return (
        <span ref={box} className="relative flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
            <span
                ref={mirror}
                aria-hidden
                className="pointer-events-none invisible absolute top-0 left-0 flex w-max items-center gap-3"
            >
                {entries.map(({ key, node }) => (
                    <span key={key} className="flex shrink-0 items-center gap-1.5">
                        {node}
                    </span>
                ))}
            </span>
            {entries.slice(0, entries.length - hidden).map(({ key, node }) => (
                <span key={key} className="flex min-w-0 items-center gap-1.5">
                    {node}
                </span>
            ))}
            {hidden > 0 && (
                <span className={noteClassName}>+{hidden}</span>
            )}
        </span>
    );
}

/** A call's file as a tab can open it: under the chat's folder when it's in it. */
function fileTarget(path: string, cwd: string | undefined) {
    return resolveFileRef(cwd, { path: path.replace(/\\/g, "/") });
}

/** A copy button whose icon turns to a check once the text lands. */
function CopyAction({ label, text }: { label: string; text: string }) {
    const [copied, copy] = useCopy();
    return (
        <IconButton label={label} side="top" className="size-5" onClick={() => copy(text)}>
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </IconButton>
    );
}

/**
 * Quick actions at a line's end, shown on hover: open a file in a tab or
 * copy its path, copy a command or type it into a new terminal (not run:
 * the agent's shell and the user's may not speak the same syntax), copy a
 * pattern, open or copy a URL.
 */
function LineActions({ part }: { part: ToolPart }) {
    const cwd = use(ChatCwd);
    const call = part.call;
    let actions: ReactNode = null;
    if (call.kind === "readFile" || call.kind === "editFile" || call.kind === "writeFile") {
        const target = fileTarget(call.path, cwd);
        if (!target) return null;
        const line = call.kind === "readFile" && call.offset ? { line: call.offset } : undefined;
        actions = (
            <>
                <IconButton
                    label="Open in tab"
                    side="top"
                    className="size-5"
                    onClick={() => openFileTab(target.cwd, target.path, line)}
                >
                    <ArrowSquareOutIcon className="size-3.5" />
                </IconButton>
                <CopyAction label="Copy path" text={fullPath(target)} />
            </>
        );
    } else if (call.kind === "exec") {
        actions = (
            <>
                <CopyAction label="Copy command" text={call.command} />
                <IconButton
                    label="Open in terminal"
                    tooltip="Type into a new terminal"
                    side="top"
                    className="size-5"
                    onClick={() => openTerminal(cwd, call.command)}
                >
                    <TerminalIcon className="size-3.5" />
                </IconButton>
            </>
        );
    } else if (call.kind === "search" || call.kind === "glob") {
        actions = <CopyAction label="Copy pattern" text={call.pattern} />;
    } else if (call.kind === "webFetch") {
        actions = (
            <>
                <IconButton label="Open link" side="top" className="size-5" onClick={() => openLink(call.url)}>
                    <ArrowSquareOutIcon className="size-3.5" />
                </IconButton>
                <CopyAction label="Copy URL" text={call.url} />
            </>
        );
    } else if (call.kind === "webSearch") {
        actions = <CopyAction label="Copy query" text={call.query} />;
    }
    if (!actions) return null;
    return (
        // Over the line's end (what came of it) while hovered, on the pane's own colour.
        <div className="pointer-events-none absolute top-0 right-0 flex h-6.5 items-center gap-0.5 bg-bg pl-2 opacity-0 transition-opacity duration-150 group-hover/row:pointer-events-auto group-hover/row:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 compact:h-5.5">
            {actions}
        </div>
    );
}

/** Each file a run of changes touched, with its lines added and removed, in first-touched order. */
function fileCounts(parts: ToolPart[]) {
    return editedFiles(parts).map((path) => {
        let added = 0;
        let removed = 0;
        for (const part of parts) {
            if (pathOf(part.call) !== path) continue;
            const change = changeOf(part);
            added += change?.additions ?? 0;
            removed += change?.deletions ?? 0;
        }
        return { path, added, removed };
    });
}

/** How near its end an open thought must be scrolled to keep following as it streams. */
const LIVE_EDGE = 24;

/**
 * An open thought: its text under the line, unboxed, scrolling past a
 * screenful. While live it follows the newest words unless scrolled up.
 */
function ThoughtBody({ text, live }: { text: string; live: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    const atEdge = useRef(true);
    useLayoutEffect(() => {
        const el = ref.current;
        if (live && atEdge.current && el) el.scrollTop = el.scrollHeight;
    });
    return (
        <div
            ref={ref}
            onScroll={(e) => {
                const el = e.currentTarget;
                atEdge.current = el.scrollHeight - el.scrollTop - el.clientHeight <= LIVE_EDGE;
            }}
            className="max-h-96 overflow-auto py-1"
        >
            <Markdown className="markdown-small" streaming={live}>
                {text}
            </Markdown>
        </div>
    );
}

/** Calls quicker than this don't say how long they took. */
const SLOW_MS = 3000;

/** How long a call has been going, ticking. */
function LiveDuration({ since }: { since: number }) {
    const ms = useNow() - since;
    return ms >= SLOW_MS ? <span className={noteClassName}>{formatElapsed(ms)}</span> : null;
}

/** How long a slow call took, or has been going while it runs. A subagent's row says its own. */
function Duration({ part, running }: { part: ToolPart; running: boolean }) {
    if (part.startedAt === undefined || part.call.kind === "subagent") return null;
    if (running) return <LiveDuration since={part.startedAt} />;
    if (part.endedAt === undefined) return null;
    const ms = part.endedAt - part.startedAt;
    return ms >= SLOW_MS ? <span className={noteClassName}>{formatElapsed(ms, { round: true })}</span> : null;
}

/** Each distinct file (and range) a run of reads covered, in order. */
function readFiles(parts: ToolPart[]) {
    const seen = new Set<string>();
    return parts.flatMap((part) => {
        const path = pathOf(part.call);
        if (!path) return [];
        const range = readRange(part.call);
        const key = `${path.replace(/\\/g, "/").toLowerCase()}|${range ?? ""}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ key, path, range }];
    });
}

function ItemLine({ item, streaming }: { item: GroupItem; streaming: boolean }) {
    const cwd = use(ChatCwd);
    // Everything starts folded (a live thought's preview is on its line)
    // unless Settings › Chats keeps that kind open; a click toggles it.
    const startOpen = useSettingsStore((s) =>
        item.kind === "thought" ? s.settings.chat.reasoningExpanded : s.settings.chat.toolOutputExpanded
    );
    const [open, setOpen] = useState(startOpen);
    // A call's line shows its latest run when it ran more than once.
    const shown = item.kind === "call" ? latestOf(item) : undefined;
    const call = shown?.call;
    const chatId = call && chatIdOf(call);
    const chatName = useChatsStore((s) =>
        chatId ? s.chats.find((c) => c.id === chatId)?.title?.trim() || undefined : undefined
    );

    const denied = !!shown && isDenied(shown);
    const failed = !!shown && shown.isError && !denied;
    const running =
        (!!shown && isRunning(shown, streaming)) || (isRun(item) && item.parts.some((p) => isRunning(p, streaming)));
    const live = running || (item.kind === "thought" && item.live);

    let label: string;
    // The label is a command's description rather than a verb.
    let described = false;
    let target: ReactNode = null;
    // A lone file's changed lines, at the line's end.
    let counts: ReactNode = null;
    const notes: string[] = [];
    if (item.kind === "thought") {
        label = item.live ? "Thinking" : "Thought";
        const preview = thoughtPreview(item.part.text, item.live);
        // Open, the thought itself is under the line.
        if (preview && !open) target = <span className={softTargetClassName}>{preview}</span>;
    } else if (item.kind === "edits") {
        // A run of only writes says so, as a lone write's line does.
        const writes = item.parts.every((p) => p.call.kind === "writeFile");
        label = writes ? (running ? "Writing" : "Wrote") : running ? "Editing" : "Edited";
        const files = fileCounts(item.parts);
        if (files.length === 1) {
            target = <FileName path={files[0]!.path} full />;
            counts = <Counts added={files[0]!.added} removed={files[0]!.removed} />;
        } else {
            target = (
                <FittedFiles
                    entries={files.map(({ path, added, removed }) => ({
                        key: path,
                        node: (
                            <>
                                <FileName path={path} />
                                <Counts added={added} removed={removed} />
                            </>
                        )
                    }))}
                />
            );
        }
    } else if (item.kind === "reads") {
        label = running ? "Reading" : "Read";
        const files = readFiles(item.parts);
        if (files.length === 1) {
            target = <FileName path={files[0]!.path} full />;
            if (files[0]!.range) notes.push(files[0]!.range);
        } else {
            target = (
                <FittedFiles
                    entries={files.map(({ key, path, range }) => ({
                        key,
                        node: (
                            <>
                                <FileName path={path} />
                                {range && <span className={noteClassName}>{range}</span>}
                            </>
                        )
                    }))}
                />
            );
        }
    } else if (item.kind === "searches") {
        label = running ? "Searching" : "Searched";
        const patterns = [...new Set(item.parts.flatMap((p) => searchTarget(p.call) ?? []))];
        target = <span className={targetClassName}>{patterns.join(", ")}</span>;
        const hits = runHits(item.parts);
        if (hits) notes.push(hits);
    } else {
        // Repeats say it as the first run did ("(second run)" isn't news), with the latest outcome.
        const content = lineContent({ ...shown!, call: item.part.call }, running, cwd, chatName);
        label = content.label;
        described = !!content.described;
        const path = pathOf(call!);
        if (path) {
            const change = changeOf(shown!);
            target = <FileName path={path} full />;
            if (!shown!.isError) counts = <Counts added={change?.additions ?? 0} removed={change?.deletions ?? 0} />;
            const range = readRange(call!);
            if (range) notes.push(range);
        } else if (content.detail) {
            target = <span className={described ? describedTargetClassName : targetClassName}>{content.detail}</span>;
        }
        if (content.note) notes.push(content.note);
        if (item.repeats) notes.push(`×${item.repeats.length + 1}`);
    }

    const body =
        item.kind === "thought" ? (
            item.part.text.trim() && <ThoughtBody text={item.part.text} live={item.live} />
        ) : isRun(item) ? (
            // Every change, read or search on its own line.
            <div className="flex flex-col pb-1">
                {item.parts.map((part) => (
                    <Item key={part.id} item={{ kind: "call", part }} streaming={streaming} />
                ))}
            </div>
        ) : (
            <CallBody part={shown!} />
        );

    const icon = call
        ? iconOf(call)
        : item.kind === "edits"
          ? PencilSimpleIcon
          : item.kind === "reads"
            ? FileGlyph
            : item.kind === "searches"
              ? MagnifyingGlassIcon
              : ThoughtIcon;
    const line = (
        <>
            <LineIcon icon={icon} open={body ? open : undefined} />
            <span className={cn(described ? descriptionClassName : verbClassName, live && "shimmer")}>{label}</span>
            {target}
            <span className={lineEndClassName}>
                {counts}
                {notes.length > 0 && <span className={noteClassName}>{notes.join(" · ")}</span>}
                {shown && <Duration part={shown} running={running} />}
                {failed && <span className="shrink-0 text-xs text-danger">{failureOf(shown)}</span>}
                {denied && (
                    <span className={noteClassName}>{isSecretRequest(shown.call) ? "declined" : "denied"}</span>
                )}
            </span>
        </>
    );

    // Beside the line, not in it: the line is itself a button when it opens.
    const actions = shown && <LineActions part={shown} />;
    if (!body) {
        return (
            <div className="group/row relative">
                <div className={lineClassName}>{line}</div>
                {actions}
            </div>
        );
    }
    return (
        <Collapsible.Root open={open} onOpenChange={setOpen}>
            <div className="group/row relative">
                <Collapsible.Trigger className={cn(lineClassName, "cursor-pointer")}>{line}</Collapsible.Trigger>
                {actions}
            </div>
            <Collapsible.Panel className={panelTransition}>
                <div className={lineBodyClassName}>{body}</div>
            </Collapsible.Panel>
        </Collapsible.Root>
    );
}

/** Each part's change, worked out once: parts are immutable snapshots, replaced when they change. */
const changes = new WeakMap<ToolPart, FileChange | null>();

/**
 * Before → after of a file change, from what the call asked for. Line
 * numbers only for a new file's content, the whole file.
 */
function changeOf(part: ToolPart): FileChange | undefined {
    let change = changes.get(part);
    if (change === undefined) {
        change = readChange(part) ?? null;
        changes.set(part, change);
    }
    return change ?? undefined;
}

function readChange(part: ToolPart): FileChange | undefined {
    const call = part.call;
    const name = (call.kind === "editFile" || call.kind === "writeFile") && call.path.replace(/\\/g, "/");
    if (!name) return undefined;
    const [before, after, numbered] =
        call.kind === "editFile" ? [call.oldString ?? "", call.newString ?? "", false] : ["", call.content ?? "", true];
    if (!before && !after) return undefined;
    // An edit's strings are snippets, rarely ending in a newline: without
    // one the diff marks "No newline at end of file" on both sides.
    const eol = (text: string) => (text && !text.endsWith("\n") ? `${text}\n` : text);
    const diff = parseDiffFromFile({ name, contents: eol(before) }, { name, contents: eol(after) });
    let additions = 0;
    let deletions = 0;
    for (const hunk of diff.hunks) {
        additions += hunk.additionLines;
        deletions += hunk.deletionLines;
    }
    return { diff, additions, deletions, numbered };
}

/** Each read's file view, worked out once, as `changes`. */
const views = new WeakMap<ToolPart, FileRead | null>();

/** What a finished read came back with, as the file's lines; undefined for anything else. */
function viewOf(part: ToolPart): FileRead | undefined {
    const call = part.call;
    if (call.kind !== "readFile" || part.isError || !part.output) return undefined;
    let view = views.get(part);
    if (view === undefined) {
        view = toFileRead(call.path, part.output) ?? null;
        views.set(part, view);
    }
    return view ?? undefined;
}

/** A command's output line by how it reads: a pass in green, a failure or error in red. */
function toneOf(line: string): string | undefined {
    if (/^\s*(?:✓|√|✔)|^\s*(?:PASS|ok)\b|^\s*\d+ pass(?:ed|ing)?\b/.test(line)) return "text-success";
    if (/^\s*(?:✗|×|✘)|^\s*(?:FAIL|FAILED)\b|\berror\b|^\s*\d+ fail(?:ed|ing|ures?)?\b|\bpanicked\b/i.test(line))
        return "text-danger";
    return undefined;
}

/** Verbatim mono lines, the tail past `MAX_LINES` counted rather than shown; `toned`, passes and failures coloured. */
function Lines({ text, toned, className }: { text: string; toned?: boolean; className?: string }) {
    const lines = text.replace(/\n+$/, "").split("\n");
    const hidden = Math.max(0, lines.length - MAX_LINES);
    return (
        <div className={className}>
            {lines.slice(0, MAX_LINES).map((line, i) => (
                <div key={i} className={cn("min-h-[18px] whitespace-pre", toned && toneOf(line))}>
                    {line}
                </div>
            ))}
            {hidden > 0 && (
                <div className="pt-0.5 font-sans text-muted">
                    {hidden.toLocaleString()} more {hidden === 1 ? "line" : "lines"}
                </div>
            )}
        </div>
    );
}

/** Input as pretty JSON; nothing for none or `{}`. */
function json(value: JsonValue | undefined) {
    if (value === undefined || value === null) return "";
    if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return "";
    return JSON.stringify(value, null, 2);
}

/**
 * What exactly was asked, when the line cut it short: the whole command,
 * pattern, URL or input. Nothing for file calls, whose line names the file.
 */
function invocationOf(part: ToolPart, cwd: string | undefined): string {
    const call = part.call;
    switch (call.kind) {
        case "exec":
            return `$ ${call.command}`;
        case "search":
            return call.path ? `${call.pattern}\nin ${shortPath(call.path, cwd)}` : call.pattern;
        case "glob":
            return call.pattern;
        case "webFetch":
            return call.prompt ? `${call.url}\n${call.prompt}` : call.url;
        case "webSearch":
            return call.query;
        case "unknown": {
            const skill = skillOf(call);
            if (skill) return skill.args ? `${skill.name}\n${skill.args}` : skill.name;
            return toolSearch(call)?.query ?? json(call.input);
        }
        case "mcp":
            return json(call.input);
        case "subagent":
            return call.prompt ?? call.description;
        case "readFile":
        case "writeFile":
        case "editFile":
        case "todo":
            return "";
    }
}

/** An open call: a diff or a task list, else one block with the invocation over the output. */
function CallBody({ part }: { part: ToolPart }): ReactNode {
    const cwd = use(ChatCwd);
    const call = part.call;
    // A refused list wasn't kept: what's wrong with it shows instead.
    if (call.kind === "todo" && !part.isError) {
        return <TodoList items={call.items} className={cn(blockClassName, "gap-1 text-xs")} />;
    }
    const change = changeOf(part);
    if (change && !part.isError) return <DiffView change={change} className="mt-0.5 mb-2" />;
    const read = viewOf(part);
    if (read) return <FileView read={read} className="mt-0.5 mb-2" />;
    // A browser tab's screenshot: the picture the agent got.
    const screenshot = call.kind === "mcp" && isOwnServer(call.server) && call.tool === "browser_screenshot";
    if (screenshot && !part.isError && part.resolved) {
        return (
            <div className="mt-0.5 mb-2">
                <Shown part={part} />
            </div>
        );
    }

    // What a search or listing found, as files to open; anything unreadable shows as it came.
    const found = !part.isError ? foundIn(call, part.output) : undefined;
    if (found) return <SearchResults found={found} pattern={call.kind === "search" ? call.pattern : undefined} />;

    const invocation = invocationOf(part, cwd);
    const output = part.output?.trim() ? part.output : "";
    if (!invocation && !output) return null;
    if (call.kind === "exec") {
        // A command's block ends with how it went: its exit when it failed, and how long it took.
        const took =
            part.startedAt !== undefined && part.endedAt !== undefined
                ? formatElapsed(part.endedAt - part.startedAt, { round: true })
                : undefined;
        const failure = part.isError && !isDenied(part) ? failureOf(part) : undefined;
        return (
            <div className="mt-0.5 mb-2 overflow-hidden rounded-lg border border-border/80 bg-surface">
                <div className="flex flex-col gap-1.5 overflow-x-auto px-3 py-2 font-mono text-xs leading-[18px]">
                    <Lines text={invocation} className="text-text" />
                    {output && <Lines text={output} toned={!part.isError} className={part.isError ? "text-danger" : "text-muted"} />}
                </div>
                {(failure || took) && (
                    <div className="flex h-7 items-center gap-2.5 border-t border-border/80 px-3 text-xs text-muted tabular-nums">
                        {failure && <span className="text-danger">{failure}</span>}
                        {took && <span>{took}</span>}
                    </div>
                )}
            </div>
        );
    }
    return (
        <div className={cn(blockClassName, "flex flex-col gap-1.5 font-mono text-xs leading-[18px]")}>
            {invocation && <Lines text={invocation} className="text-text" />}
            {output && <Lines text={output} className={part.isError ? "text-danger" : "text-muted"} />}
        </div>
    );
}

