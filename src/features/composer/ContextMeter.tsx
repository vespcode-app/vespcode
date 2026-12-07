import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { ArrowsInLineVerticalIcon, CaretRightIcon } from "@phosphor-icons/react";
import type { ContextPart, ContextWindow } from "@/proto";
import { cn } from "@/lib/cn";
import { formatTokens } from "@/lib/format";
import { Collapsible, Ring, Tooltip } from "@/ui";
import { cardFooterButtonClassName, cardFooterClassName, chipClassName, chipTriggerClassName, popupClassName } from "@/ui/chip";

/** `/compact` from the meter's card. */
export type CompactAction = {
    run: () => void;
    disabled?: boolean;
    /** Why it's disabled, in a few words. */
    reason?: string;
};

/** The ring's tone and the card's bar, by how close the window is to full, or to compacting. */
const LEVELS = [
    { from: 0.9, text: "text-danger", bar: "bg-danger", held: "hover:text-danger data-[popup-open]:text-danger" },
    { from: 0.7, text: "text-warning", bar: "bg-warning", held: "hover:text-warning data-[popup-open]:text-warning" },
    // The neutral one lifts to the text colour, as every chip does.
    { from: 0, text: "text-muted", bar: "bg-text/80", held: "" }
];

/**
 * How full the chat's context window is, as a ring under the composer, the
 * numbers in its tooltip: amber past 70% of the way to where the agent
 * compacts by itself (or to full), red past 90%. Given `compact` (the chat's
 * agent has `/compact`) it opens a card instead: the window as a bar, what
 * fills it, and a button that compacts.
 */
export function ContextMeter({
    context,
    compact,
    autoCompactAt
}: {
    context: ContextWindow | undefined;
    compact?: CompactAction;
    /**
     * Where the agent compacts by itself, in tokens, when the user set it
     * (Claude); else it's where the agent last said.
     */
    autoCompactAt?: number;
}) {
    const [open, setOpen] = useState(false);
    if (context?.tokens === undefined || !context.window) return null;
    const { tokens, window: capacity } = context;
    const fraction = Math.min(tokens / capacity, 1);
    const percent = Math.round(fraction * 100);
    const counts = `${formatTokens(tokens)} of ${formatTokens(capacity)} tokens`;
    const at = autoCompactAt ?? context.breakdown?.autoCompactAt;
    const auto = at && at < capacity ? at : undefined;
    const level = LEVELS.find((l) => tokens / (auto ?? capacity) > l.from) ?? LEVELS[2]!;
    const label = `Context ${percent}% full`;
    const chip = (
        <>
            <Ring fraction={fraction} />
            <span aria-hidden>{percent}%</span>
        </>
    );

    if (!compact) {
        return (
            <Tooltip>
                <Tooltip.Trigger
                    render={
                        <span
                            role="img"
                            aria-label={label}
                            className={cn(chipClassName, "shrink-0 gap-1 px-1 tabular-nums", level.text)}
                        >
                            {chip}
                        </span>
                    }
                />
                <Tooltip.Content side="top" align="end">
                    <span className="flex flex-col tabular-nums">
                        <span>
                            {label} · {counts}
                        </span>
                        {auto && <span className="text-muted">Compacts by itself near {formatTokens(auto)}</span>}
                    </span>
                </Tooltip.Content>
            </Tooltip>
        );
    }

    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Popover.Trigger
                aria-label={label}
                className={cn(
                    chipTriggerClassName,
                    "shrink-0 gap-1 px-1.5 tabular-nums",
                    level.text,
                    level.held
                )}
            >
                {chip}
            </Popover.Trigger>
            <Popover.Portal>
                <Popover.Positioner side="top" align="end" sideOffset={6} collisionPadding={12}>
                    <Popover.Popup aria-label="Context window" className={cn(popupClassName, "w-72 rounded-lg p-1")}>
                        <div className="flex flex-col gap-2.5 px-2 pt-2 pb-1.5">
                            <div className="flex items-baseline justify-between gap-2 text-[13px]">
                                <span className="font-medium">Context window</span>
                                <span className={cn("tabular-nums", level.text)}>{percent}%</span>
                            </div>
                            <div className="text-xs text-muted tabular-nums">
                                <span className="font-medium text-text">{formatTokens(tokens)}</span> of{" "}
                                {formatTokens(capacity)} tokens
                            </div>
                            <Breakdown
                                tokens={tokens}
                                capacity={capacity}
                                auto={auto}
                                start={context.breakdown?.start}
                                bar={level.bar}
                            />
                        </div>
                        <div className={cardFooterClassName}>
                            <button
                                type="button"
                                disabled={compact.disabled}
                                onClick={() => {
                                    setOpen(false);
                                    compact.run();
                                }}
                                className={cn(cardFooterButtonClassName, "h-7 text-[13px] hover:bg-hover")}
                            >
                                <ArrowsInLineVerticalIcon className="size-3.5 shrink-0" />
                                <span className="min-w-0 flex-1 truncate">Compact the conversation</span>
                                {compact.disabled && compact.reason && (
                                    <span className="shrink-0 text-[11px] text-muted">{compact.reason}</span>
                                )}
                            </button>
                        </div>
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}

/** A stretch of the window: one segment of the bar and its row. */
type Slice = { id: string; name: string; tokens: number; fill: string; parts?: ContextPart[] };

/**
 * The window as a bar, and what each stretch of it holds. The messages are
 * what the agent's estimate of the rest (`start`) leaves of `tokens`; an
 * estimate that comes to more than those isn't shown.
 */
function Breakdown({
    tokens,
    capacity,
    auto,
    start = [],
    bar
}: {
    tokens: number;
    capacity: number;
    auto: number | undefined;
    start: ContextPart[] | undefined;
    bar: string;
}) {
    const [hot, setHot] = useState<string | null>(null);
    const started = start.reduce((sum, part) => sum + part.tokens, 0);
    const split = started > 0 && started < tokens;
    const limit = auto ?? capacity;
    const free = Math.max(limit - tokens, 0);
    const used: Slice[] = split
        ? [
              { id: "messages", name: "Messages", tokens: tokens - started, fill: bar },
              {
                  id: "start",
                  name: "Loaded at start",
                  tokens: started,
                  fill: "bg-muted",
                  parts: start.toSorted((a, b) => b.tokens - a.tokens)
              }
          ]
        : [];
    const rest: Slice[] = [
        {
            id: "free",
            name: !auto ? "Free" : free > 0 ? "Free until it compacts" : "Compacts on the next turn",
            tokens: free,
            fill: "bg-border"
        }
    ];
    if (auto) {
        rest.push({
            id: "kept",
            name: "Kept free by auto-compact",
            tokens: Math.max(capacity - Math.max(auto, tokens), 0),
            fill: "hatch"
        });
    }
    // In the order the window fills; the rows put the conversation first.
    const segments = [...(split ? used.toReversed() : [{ id: "used", tokens, fill: bar }]), ...rest];

    return (
        <>
            <div aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-[2px]">
                {segments.map(
                    (segment) =>
                        segment.tokens > 0 && (
                            <span
                                key={segment.id}
                                className={cn(
                                    "min-w-1 basis-0 rounded-[1px] transition-[flex-grow,opacity] duration-300 ease-out",
                                    segment.fill,
                                    hot && hot !== segment.id && "opacity-30"
                                )}
                                // Shares of the window: they needn't add up to 1 exactly.
                                style={{ flexGrow: (segment.tokens / capacity) * 100 }}
                            />
                        )
                )}
            </div>
            <div className="-mx-1.5 flex flex-col text-xs" onMouseLeave={() => setHot(null)}>
                {[...used, ...rest].map((slice) => {
                    const hover = { onMouseEnter: () => setHot(slice.id) };
                    const content = (
                        <>
                            <span aria-hidden className={cn("size-2 shrink-0 rounded-[2px]", slice.fill)} />
                            <span className="truncate">{slice.name}</span>
                            {slice.parts && (
                                <CaretRightIcon className="size-3 shrink-0 text-muted transition-transform duration-150 group-data-panel-open/slice:rotate-90" />
                            )}
                            <span className="ml-auto pl-2 text-[11px] text-muted tabular-nums">{formatTokens(slice.tokens)}</span>
                        </>
                    );
                    if (!slice.parts) {
                        return (
                            <div key={slice.id} {...hover} className={rowClassName}>
                                {content}
                            </div>
                        );
                    }
                    return (
                        <Collapsible key={slice.id} {...hover}>
                            <Collapsible.Trigger showIcon={false} className={cn(rowClassName, "group/slice w-full")}>
                                {content}
                            </Collapsible.Trigger>
                            <Collapsible.Panel>
                                {slice.parts.map((part) => (
                                    <div
                                        key={part.name}
                                        className="flex h-6 items-center justify-between gap-2 pr-1.5 pl-6 text-[11px] text-muted tabular-nums"
                                    >
                                        <span className="truncate">{part.name}</span>
                                        <span>{formatTokens(part.tokens)}</span>
                                    </div>
                                ))}
                            </Collapsible.Panel>
                        </Collapsible>
                    );
                })}
            </div>
        </>
    );
}

const rowClassName =
    "flex h-6.5 min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs font-normal text-text select-none transition-colors duration-150 hover:bg-hover/60";
