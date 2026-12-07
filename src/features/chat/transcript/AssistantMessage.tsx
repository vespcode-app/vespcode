import { use, useEffect, useState } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { ArrowsSplitIcon, CaretRightIcon } from "@phosphor-icons/react";
import type { Message, MessagePart } from "@/proto";
import { cn } from "@/lib/cn";
import { formatElapsed, useNow } from "@/lib/time";
import { useSettingsStore, type ToolCalls } from "@/features/settings";
import { Spinner } from "@/ui";
import { pendingInputs } from "../fold";
import { foldText } from "../find";
import { FindNeedle, LiveTasks } from "./context";
import { lineClassName, panelTransition } from "./line";
import { drawsAny, toBlocks } from "./blocks";
import { CopyButton, ReplyAction } from "./ReplyAction";
import { TurnParts } from "./Parts";
import { isShowing } from "./showing";
import { subagentState } from "./subagents";
import { TurnChanges, type ReplyTurn } from "./TurnChanges";
import { isPlumbing, isRunning } from "./tools";

const formatDuration = (ms: number) => formatElapsed(ms, { round: true });

/** A turn's parts, stacked. */
const STACK = "flex flex-col gap-3 compact:gap-2";

/** The muted line over a turn's work: "Worked for 38s · 5 steps". */
const headerClassName =
    "flex h-5.5 max-w-full items-center gap-1.5 text-left text-xs text-muted tabular-nums transition-colors duration-150";

/** "· 5 steps": the lines a turn's folded work draws. */
function stepsLabel(sections: Section[], show: ToolCalls): string {
    const steps = sections.reduce(
        (sum, s) =>
            sum +
            toBlocks(s.work, false, show).reduce(
                (n, b) => n + (b.kind === "group" ? b.items.length : b.kind === "agents" ? b.parts.length : 0),
                0
            ),
        0
    );
    return steps ? ` · ${steps} ${steps === 1 ? "step" : "steps"}` : "";
}

/**
 * Under a turn in progress, from its first moment to its last: dots that
 * wave while it works and breathe while it waits,
 * "Working", "Thinking" while nothing at its tail is live, or "Waiting for
 * you" while it asks something, then how long the turn has run. It never
 * leaves while the turn runs, so the wait between two calls changes a word
 * rather than adding and removing a row.
 */
function StatusRow({ since, label, waiting }: { since: number; label: string; waiting: boolean }) {
    const now = useNow();
    return (
        <div className={cn(lineClassName, "text-muted")}>
            <Spinner mode={waiting ? "breathe" : "wave"} label={waiting ? "Waiting for you" : label} />
            <span className={cn("shrink-0", !waiting && "shimmer")}>{waiting ? "Waiting for you" : label}</span>
            <span className="shrink-0 tabular-nums opacity-70">{formatDuration(now - since)}</span>
        </div>
    );
}

/**
 * Whether a running turn's tail already shows it's alive: the reply
 * streaming, a thought, a call or compaction under way. A call counts as
 * under way while any of the calls made with it is: parallel calls finish
 * in any order.
 */
function tailIsLive(parts: MessagePart[]): boolean {
    const tail = parts.findLast(
        (p) => !((p.kind === "text" || p.kind === "reasoning") && !p.text.trim()) && !isPlumbing(p)
    );
    switch (tail?.kind) {
        case "text":
        case "reasoning":
            return true;
        case "tool":
            return isRunning(tail, true) || parts.some((p) => p.kind === "tool" && !p.resolved && !isPlumbing(p));
        case "compaction":
            return tail.status === "running";
        default:
            return false;
    }
}

/** How long a running turn's tail must sit idle before "Thinking" shows under it. */
const IDLE_MS = 2000;

/**
 * Whether the turn has been idle for `IDLE_MS`, at the same tail: the gap
 * between one call ending and the next starting is usually a few
 * milliseconds, and a "Thinking" row in each would blink in and out.
 */
function useSettledIdle(idle: boolean, parts: MessagePart[]): boolean {
    const tail = parts.at(-1);
    const at = `${parts.length}:${tail?.id ?? ""}:${tail?.kind === "tool" ? String(tail.resolved) : ""}`;
    const [settledAt, setSettledAt] = useState<string>();
    useEffect(() => {
        if (!idle) return;
        const timer = setTimeout(() => setSettledAt(at), IDLE_MS);
        return () => clearTimeout(timer);
    }, [idle, at]);
    return idle && settledAt === at;
}

/** Forks the chat from this reply into a new one. */
function ForkButton({ onFork }: { onFork: () => unknown }) {
    const [forking, setForking] = useState(false);
    const fork = async () => {
        setForking(true);
        try {
            await onFork();
        } finally {
            setForking(false);
        }
    };
    return (
        <ReplyAction
            tooltip="Fork from here"
            aria-label="Fork from here"
            disabled={forking}
            onClick={() => void fork()}
            className="size-6"
        >
            <ArrowsSplitIcon className="size-3.5" />
        </ReplyAction>
    );
}

/** "Worked for 1m 5s"; "Stopped after 12s" for a turn cut short. Nothing for a finished turn with no time. */
function workedLabel(message: Message, hasWork: boolean): string | null {
    const duration = message.durationMs !== undefined ? formatDuration(message.durationMs) : null;
    if (message.status === "aborted") return duration ? `Stopped after ${duration}` : "Stopped";
    return duration ? `Worked for ${duration}` : hasWork ? "Worked" : null;
}

const isWork = (part: MessagePart) =>
    (part.kind === "tool" && !isShowing(part) && !isPlumbing(part)) || (part.kind === "reasoning" && !!part.text.trim());

/** What stays in view when a turn's work folds: what it asked, showed, or woke for. */
const isKept = (part: MessagePart) =>
    part.kind === "input" || part.kind === "wake" || (part.kind === "tool" && isShowing(part));

/** A stretch of a finished turn: parts that stay in view, then the work after them that folds. */
type Section = { lead: MessagePart[]; work: MessagePart[] };

/** The turn up to its last bit of work, cut into sections at each part that stays in view. */
function toSections(parts: MessagePart[]): Section[] {
    const sections: Section[] = [{ lead: [], work: [] }];
    for (const part of parts) {
        const current = sections.at(-1)!;
        if (!isKept(part)) current.work.push(part);
        else if (current.work.length) sections.push({ lead: [part], work: [] });
        else current.lead.push(part);
    }
    return sections;
}

/**
 * What the agent did and said in one turn, in order: markdown, and thoughts
 * and tool calls grouped (consecutive file edits on one line), and errors.
 * While the turn runs, one row sits under it: "Working 1m 5s", or "Thinking"
 * whenever nothing else there is live. Once done, its work folds behind
 * "Worked for 1m 5s" in that row's place, leaving the answer (and what the
 * agent asked or showed on the way); `fold={false}` keeps the work open.
 * Given `onFork`, a finished turn offers "Fork from here" under it; given
 * `turn`, what it changed in the checkout.
 */
export function AssistantMessage({
    message,
    fold = true,
    onFork,
    turn
}: {
    message: Message;
    fold?: boolean;
    /** Forks the chat from this reply; may resolve once the fork is open. */
    onFork?: () => unknown;
    /** The turn it's the reply of: its footer shows what that changed. */
    turn?: ReplyTurn;
}) {
    const streaming = message.status === "streaming";
    const parts = message.parts;
    // What copy takes: the text after the last bit of work, i.e. the answer.
    const lastWork = parts.findLastIndex((p) => p.kind !== "text");
    const answer = parts
        .slice(lastWork + 1)
        .flatMap((p) => (p.kind === "text" && p.text.trim() ? [p.text] : []))
        .join("\n\n");

    const show = useSettingsStore((s) => s.settings.chat.toolCalls);
    // Settings › Chats can keep thoughts or tool output open; the turn stays open with them.
    const expanded = useSettingsStore((s) => s.settings.chat.toolOutputExpanded || s.settings.chat.reasoningExpanded);
    const live = use(LiveTasks);
    const needle = use(FindNeedle);
    const [userOpen, setUserOpen] = useState<boolean>();

    // What opens the turn and stays in view (a wake divider) sits over the header.
    const firstOther = parts.findIndex((p) => !isKept(p));
    const leadCount = firstOther < 0 ? parts.length : firstOther;

    const waiting = streaming && pendingInputs(parts).length > 0;
    // "Final reply only" shows none of the work, so nothing there is live but the reply.
    const finalOnly = show === "final-only";
    const idle = useSettledIdle(
        streaming && !waiting && (finalOnly ? parts.at(-1)?.kind !== "text" : !tailIsLive(parts)),
        parts
    );

    if (streaming) {
        return (
            <div className={STACK}>
                <TurnParts parts={parts} streaming />
                <StatusRow
                    since={message.createdAt}
                    label={idle && !finalOnly ? "Thinking" : "Working"}
                    waiting={waiting}
                />
            </div>
        );
    }

    const foldEnd = parts.findLastIndex(isWork);
    // "Final reply only" already drops the work, interim text included.
    const sections = fold && show !== "final-only" ? toSections(parts.slice(0, foldEnd + 1)) : [];
    const foldable = sections.some((s) => drawsAny(s.work, show));
    const label = workedLabel(message, foldEnd >= 0);
    // A subagent still running in the background never hides behind the fold.
    const running = parts.some(
        (p) =>
            p.kind === "tool" &&
            p.call.kind === "subagent" &&
            subagentState(
                p,
                false,
                live.some((t) => t.toolCallId === p.id)
            ) === "running"
    );
    // Find-in-chat searches what's drawn: a fold with the text in a reply opens for it.
    const found =
        !!needle &&
        sections.some((s) => s.work.some((p) => p.kind === "text" && foldText(p.text).includes(needle)));
    const open = userOpen ?? (expanded || running || found);

    // Copy and fork; with the turn's changes, after them and a hairline.
    const buttons = (answer || onFork) && (
        <>
            {answer && <CopyButton text={answer} />}
            {onFork && <ForkButton onFork={onFork} />}
        </>
    );
    const footer = (answer || onFork || turn) && (
        <div className="-mt-1 flex h-6 items-center gap-0.5 text-xs text-muted">
            {turn ? <TurnChanges turn={turn}>{buttons}</TurnChanges> : buttons}
        </div>
    );

    if (!foldable) {
        return (
            <div className={STACK}>
                <TurnParts parts={parts.slice(0, leadCount)} streaming={false} />
                {label && <div className={headerClassName}>{label}</div>}
                <TurnParts parts={parts.slice(leadCount)} streaming={false} />
                {footer}
            </div>
        );
    }

    return (
        <div className={STACK}>
            {sections.map((section, i) => (
                <Collapsible.Root key={i} open={open} onOpenChange={setUserOpen} className="flex flex-col">
                    {section.lead.length > 0 && (
                        <div className={i === 0 ? `${STACK} pb-3 compact:pb-2` : STACK}>
                            <TurnParts parts={section.lead} streaming={false} />
                        </div>
                    )}
                    {i === 0 && (
                        <Collapsible.Trigger className={cn(headerClassName, "group/header self-start hover:text-text")}>
                            <CaretRightIcon className="size-3 shrink-0 transition-transform duration-150 group-data-panel-open/header:rotate-90" />
                            <span className="truncate">{`${label ?? "Worked"}${stepsLabel(sections, show)}`}</span>
                        </Collapsible.Trigger>
                    )}
                    {drawsAny(section.work, show) && (
                        // Subagent rows' hover reaches past the text: room for it, as the panel clips.
                        <Collapsible.Panel className={cn(panelTransition, "-mx-2 px-2")}>
                            <div className={`${STACK} pt-1 compact:pt-0.5`}>
                                <TurnParts parts={section.work} streaming={false} />
                            </div>
                        </Collapsible.Panel>
                    )}
                </Collapsible.Root>
            ))}
            <TurnParts parts={parts.slice(foldEnd + 1)} streaming={false} />
            {footer}
        </div>
    );
}
