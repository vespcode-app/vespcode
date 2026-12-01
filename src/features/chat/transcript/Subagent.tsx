import type { CSSProperties } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { CaretRightIcon, TerminalWindowIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { formatElapsed } from "@/lib/time";
import { usePaneChat } from "@/features/chats/pane";
import { chats } from "@/features/chats/store";
import { HARNESS_LABELS, harnessOf, HarnessMark, useCatalog } from "@/features/models";
import { ActiveHarnessMark } from "@/features/models/ActiveHarnessMark";
import { CARD_DWELL } from "@/features/sidebar/ChatRow";
import { Tooltip } from "@/ui";
import { panelTransition } from "./line";
import {
    SUBAGENT_STATE,
    subagentDetail,
    subagentName,
    useSubagent,
    useSubagents,
    type SubagentPhase
} from "./subagents";
import { singleLine, type ToolPart } from "./tools";

/** Cuts an avatar or its dot out of what's under it: a ring in the row's colour, hovered or not. */
const cutoutClassName = "ring-2 ring-[color:var(--row,var(--color-bg))] transition-shadow";

/** A subagent's round avatar: the agent's mark, its state as a dot on the corner. */
export function SubagentAvatar({ state, className }: { state: SubagentPhase; className?: string }) {
    return (
        <span
            className={cn(
                "relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface",
                className
            )}
        >
            <ActiveHarnessMark className="size-3.5" />
            <span
                className={cn(
                    "absolute -right-px -bottom-px size-2 rounded-full",
                    cutoutClassName,
                    SUBAGENT_STATE[state].dot
                )}
            />
        </span>
    );
}

/** A row: a subagent's own, or the one its stack folds into. */
const rowClassName =
    "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left compact:py-1 transition-colors hover:bg-(--row) hover:[--row:color-mix(in_srgb,var(--color-hover)_60%,var(--color-bg))] focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none focus-visible:ring-inset";

/** Consecutive subagent spawns: one is a row, more fold into a stack. */
export function SubagentStack({ parts, streaming }: { parts: ToolPart[]; streaming: boolean }) {
    if (parts.length > 1) return <Stack parts={parts} streaming={streaming} />;
    return (
        <div className="-mx-2">
            {parts.map((part) => (
                <SubagentRow key={part.id} part={part} streaming={streaming} />
            ))}
        </div>
    );
}

/** What matters most first: the order of a pile, and of whose words its row shows. */
const URGENCY: SubagentPhase[] = ["running", "failed", "stopped", "done"];

/** Avatars a pile shows; past it, the last one's place counts the rest. */
const PILE = 4;

/** Subagents' avatars, overlapping left over right so each one's state dot shows. */
function Pile({ states }: { states: SubagentPhase[] }) {
    const shown = states.length > PILE ? states.slice(0, PILE - 1) : states;
    const rest = states.length - shown.length;
    return (
        <span aria-hidden className="isolate flex shrink-0">
            {shown.map((state, i) => (
                <span
                    key={i}
                    className={cn("flex rounded-full", cutoutClassName, i > 0 && "-ml-[7px]")}
                    style={{ zIndex: PILE - i }}
                >
                    <SubagentAvatar state={state} />
                </span>
            ))}
            {rest > 0 && (
                // Barely under the avatar before it, so the count sits whole in the circle's middle.
                <span
                    className={cn(
                        "-ml-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface tracking-tight text-muted tabular-nums",
                        rest > 9 ? "text-[9px]" : "text-[10px]",
                        cutoutClassName
                    )}
                >
                    +{rest}
                </span>
            )}
        </span>
    );
}

/**
 * Subagents started together, folded into one row: their avatars in a pile,
 * how many run, failed or finished, what one of them last said, and the
 * longest any took. A click opens it onto a row each.
 */
function Stack({ parts, streaming }: { parts: ToolPart[]; streaming: boolean }) {
    const agents = useSubagents(parts, streaming);
    const ranked = [...agents].sort((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state));
    const count = (state: SubagentPhase) => agents.filter((a) => a.state === state).length;
    const running = count("running");
    const failed = count("failed");
    const stopped = count("stopped");
    const done = count("done");

    const times = agents.flatMap((a) => a.elapsed ?? []);
    const elapsed = times.length ? Math.max(...times) : null;

    // The line's words are the most urgent agent's: one with something to say, if any has.
    const urgent = ranked.filter((a) => a.state === ranked[0]!.state);
    const lead = urgent.find((a) => subagentDetail(a.part, a.state)) ?? urgent[0]!;
    const said = subagentDetail(lead.part, lead.state);
    const detail =
        done === agents.length
            ? "All completed"
            : said
              ? `${subagentName(lead.part)}: ${said}`
              : subagentName(lead.part);

    const counts = [
        running > 0 && { key: "running", text: `${running} running`, className: "shimmer" },
        failed > 0 && { key: "failed", text: `${failed} failed`, className: "text-danger" },
        stopped > 0 && { key: "stopped", text: `${stopped} stopped` },
        // Only against what isn't, and where there's room.
        running > 0 && done > 0 && { key: "done", text: `${done} done`, wide: true }
    ].filter((c) => c !== false);

    return (
        <Collapsible.Root className="-mx-2 flex flex-col">
            <Collapsible.Trigger className={cn(rowClassName, "group/stack")}>
                <Pile states={ranked.map((a) => a.state)} />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-text">{agents.length} subagents</span>
                    <span
                        className={cn(
                            "block truncate text-[11px] leading-relaxed",
                            lead.state === "failed" ? "text-danger" : "text-muted"
                        )}
                    >
                        {detail}
                    </span>
                </span>
                {counts.length > 0 && (
                    <span className="flex shrink-0 gap-1 text-xs text-muted tabular-nums">
                        {counts.map((c, i) => (
                            <span key={c.key} className={cn("gap-1", c.wide ? "hidden @lg/pane:flex" : "flex")}>
                                {i > 0 && <span>·</span>}
                                <span className={c.className}>{c.text}</span>
                            </span>
                        ))}
                    </span>
                )}
                {elapsed !== null && (
                    <span className="shrink-0 text-xs text-muted tabular-nums">
                        {formatElapsed(elapsed, { round: true })}
                    </span>
                )}
                <CaretRightIcon className="size-3.5 shrink-0 text-muted/70 transition-[color,rotate] duration-200 group-hover/stack:text-text group-data-panel-open/stack:rotate-90" />
            </Collapsible.Trigger>
            <Collapsible.Panel className={cn(panelTransition, "group/panel")}>
                {/* A rail under the pile's first avatar. */}
                <div className="ml-[19px] flex flex-col border-l border-border pl-2">
                    {parts.map((part, i) => (
                        <div
                            key={part.id}
                            style={{ "--stagger": `${Math.min(i, 8) * 22}ms` } as CSSProperties}
                            className="transition-[opacity,translate] delay-(--stagger) duration-200 ease-out group-data-ending-style/panel:delay-0 group-data-ending-style/panel:opacity-0 group-data-starting-style/panel:-translate-y-1.5 group-data-starting-style/panel:opacity-0 motion-reduce:transition-none"
                        >
                            <SubagentRow part={part} streaming={streaming} />
                        </div>
                    ))}
                </div>
            </Collapsible.Panel>
        </Collapsible.Root>
    );
}

/**
 * A spawned subagent: a round avatar (the agent's mark, a status dot on its
 * corner), the task over what it last said, its state or the first line of
 * its result, and how long it ran. Hovering shows its card; a click opens its
 * thread in the main pane.
 */
function SubagentRow({ part, streaming }: { part: ToolPart; streaming: boolean }) {
    const { state, elapsed } = useSubagent(part, streaming);
    const call = part.call;
    if (call.kind !== "subagent") return null;
    const running = state === "running";
    const failed = state === "failed";
    const visual = SUBAGENT_STATE[state];
    const detail = subagentDetail(part, state);
    const title = subagentName(part);

    const row = (
        <button
            type="button"
            aria-label={`Open ${title}`}
            onClick={() => chats.openSubagent(part.id)}
            className={cn(rowClassName, "group/subagent")}
        >
            <SubagentAvatar state={state} />
            <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-text">{title}</span>
                <span className={cn("block truncate text-[11px] leading-relaxed", failed ? "text-danger" : "text-muted")}>
                    {/* Shimmer on a span the text's width, as tool labels do. */}
                    <span className={cn(running && !detail && "shimmer")}>{detail ?? visual.label}</span>
                </span>
            </span>
            {detail !== null && state !== "done" && (
                <span className={cn("shrink-0 text-xs", failed ? "text-danger" : "text-muted", running && "shimmer")}>
                    {visual.label}
                </span>
            )}
            {elapsed !== null && (
                <span className="shrink-0 text-xs text-muted tabular-nums">
                    {formatElapsed(elapsed, { round: true })}
                </span>
            )}
            <CaretRightIcon className="size-3.5 shrink-0 text-muted/70 transition-colors group-hover/subagent:text-text" />
        </button>
    );

    return (
        <Tooltip disableHoverablePopup>
            <Tooltip.Trigger delay={CARD_DWELL} closeOnClick render={row} />
            <Tooltip.Content
                side="top"
                align="start"
                sideOffset={6}
                collisionPadding={12}
                className="w-[300px] max-w-none p-3 font-normal"
            >
                <SubagentCard title={title} model={call.model} prompt={call.prompt} state={state} elapsed={elapsed} />
            </Tooltip.Content>
        </Tooltip>
    );
}

/**
 * What a subagent row has no room for, in its hover card (like the sidebar's
 * chat card): the whole task, the model it runs on, how it stands and for how
 * long, and the prompt it was given.
 */
function SubagentCard({
    title,
    model,
    prompt,
    state,
    elapsed
}: {
    title: string;
    model?: string;
    prompt?: string;
    state: SubagentPhase;
    elapsed: number | null;
}) {
    const config = usePaneChat()?.config;
    const harness = config ? harnessOf(config) : "claude";
    const catalog = useCatalog(harness);
    // A model the spawn named, by its label when the catalog knows it; else the chat's.
    const named = model
        ? (catalog?.models.find((m) => m.id === model || m.label.toLowerCase().includes(model.toLowerCase()))
              ?.label ?? model)
        : null;
    const visual = SUBAGENT_STATE[state];
    return (
        <div className="flex flex-col gap-2.5">
            <p className="text-[13px] leading-snug font-medium break-words text-text">{title}</p>
            <div className="flex flex-col gap-1.5 border-t border-border pt-2.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                    <span className="flex w-4 shrink-0 justify-center">
                        <HarnessMark harness={harness} className="size-3.5" />
                    </span>
                    <span className="min-w-0 truncate text-text/85">
                        {named ?? (
                            <>
                                {HARNESS_LABELS[harness]}
                                <span className="text-muted/75"> · chat's model</span>
                            </>
                        )}
                    </span>
                </div>
                <div className="flex min-w-0 items-center gap-2">
                    <span className="flex w-4 shrink-0 justify-center">
                        <span className={cn("size-2 rounded-full", visual.dot)} />
                    </span>
                    <span className={cn("min-w-0 flex-1 truncate", state === "failed" ? "text-danger" : "text-text/85")}>
                        {visual.label}
                    </span>
                    {elapsed !== null && (
                        <span className="shrink-0 text-muted/75 tabular-nums">
                            {formatElapsed(elapsed, { round: true })}
                        </span>
                    )}
                </div>
                {prompt && (
                    <div className="flex min-w-0 items-center gap-2">
                        <span className="flex w-4 shrink-0 justify-center">
                            <TerminalWindowIcon className="size-3.5 text-muted" />
                        </span>
                        <span className="min-w-0 truncate text-muted">{singleLine(prompt)}</span>
                    </div>
                )}
            </div>
        </div>
    );
}
