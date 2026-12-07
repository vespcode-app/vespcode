import { ArrowsLeftRightIcon, ChatsIcon, CheckIcon, ClockCounterClockwiseIcon } from "@phosphor-icons/react";
import type { HandoffMode, HarnessId, Model } from "@/proto";
import { cn } from "@/lib/cn";
import { HARNESS_LABELS } from "./catalog";
import { HarnessMark } from "./HarnessMark";
import { ROW_PITCH } from "./ModelCard";

/**
 * The cards set beside the model picker's: siblings of its popup, which
 * clips its overflow, placed against the positioner.
 */
const sideCardClassName = cn(
    "pointer-events-auto absolute right-full mr-1.5",
    "rounded-lg border border-border bg-surface p-1 shadow-lg shadow-shadow/25",
    "transition-opacity duration-150 ease-out starting:opacity-0"
);

/** A handoff, or (same harness) resuming the session on the new model. */
type HandoffChoice = HandoffMode | "keep";

const HANDOFF_CHOICES: { mode: HandoffChoice; label: string; hint: string; icon: typeof ChatsIcon }[] = [
    { mode: "sameChat", label: "In this chat", hint: "New session, with a summary", icon: ArrowsLeftRightIcon },
    { mode: "newChat", label: "In a new chat", hint: "This one stays as it is", icon: ChatsIcon },
    { mode: "keep", label: "Keep the session", hint: "Full history, sent again uncached", icon: ClockCounterClockwiseIcon }
];

/**
 * Where to continue on another model, beside the card's top: in this chat
 * or a new one, its agent given a summary of the conversation; with
 * `canKeep` (the same harness), also by resuming the session as it is.
 */
export function HandoffCard({
    harness,
    model,
    canKeep,
    blocked,
    onSelect
}: {
    harness: HarnessId;
    model: Model;
    canKeep: boolean;
    blocked: string | null;
    onSelect: (mode: HandoffChoice) => void;
}) {
    const choices = HANDOFF_CHOICES.filter((c) => canKeep || c.mode !== "keep");
    return (
        <div
            role="group"
            aria-label={`Continue in ${HARNESS_LABELS[harness]}`}
            className={cn(sideCardClassName, "top-0 w-60")}
        >
            <div className="flex h-7 items-center gap-1.5 px-2 text-xs text-muted">
                <HarnessMark harness={harness} className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">Continue with {model.label}</span>
            </div>
            {choices.map(({ mode, label, hint, icon: Icon }, i) => (
                <button
                    key={mode}
                    type="button"
                    // Resuming waits for a running turn on its own.
                    disabled={!!blocked && mode !== "keep"}
                    // Keyboard picks land here next.
                    autoFocus={i === 0}
                    onClick={() => onSelect(mode)}
                    className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none select-none",
                        "text-text transition-colors duration-150 hover:bg-hover focus-visible:bg-hover",
                        "disabled:pointer-events-none disabled:opacity-50"
                    )}
                >
                    <Icon className="size-3.5 shrink-0 text-muted" />
                    <span className="flex min-w-0 flex-col">
                        <span className="text-[13px]">{label}</span>
                        <span className="truncate text-[11px] text-muted">{hint}</span>
                    </span>
                </button>
            ))}
            {blocked && <p className="px-2 pt-1 pb-1.5 text-[11px] text-warning">{blocked}</p>}
        </div>
    );
}

/**
 * A footer row's choices (reasoning levels, fast mode on/off), opened from
 * the card's footer and set beside the card's bottom edge, level with the
 * row that opened it: `lift` raises it one row, for the row above the last.
 */
export function SideCard<T extends string>({
    label,
    options,
    value,
    lift = false,
    onSelect
}: {
    label: string;
    options: readonly { id: T; label: string }[];
    value: T | undefined;
    lift?: boolean;
    onSelect: (value: T) => void;
}) {
    return (
        <div
            role="radiogroup"
            aria-label={label}
            style={lift ? { bottom: ROW_PITCH } : undefined}
            className={cn(sideCardClassName, "bottom-0 w-40")}
        >
            {options.map((option) => {
                const checked = option.id === value;
                return (
                    <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelect(option.id)}
                        className={cn(
                            "grid h-7 w-full grid-cols-[1fr_0.875rem] items-center gap-x-2 rounded-md px-2",
                            "text-left text-[13px] text-text outline-none select-none",
                            "transition-colors duration-150 hover:bg-hover focus-visible:bg-hover"
                        )}
                    >
                        <span>{option.label}</span>
                        {checked && <CheckIcon className="size-3.5" />}
                    </button>
                );
            })}
        </div>
    );
}
