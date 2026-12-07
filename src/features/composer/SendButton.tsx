import { ArrowUpIcon, StopIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui";

/** What the composer's main button does: send the prompt, or stop the running turn. */
export type SendMode = "send" | "stop";

const MODES: Record<SendMode, { label: string; icon: typeof ArrowUpIcon }> = {
    send: { label: "Send", icon: ArrowUpIcon },
    stop: { label: "Stop", icon: StopIcon }
};

/**
 * The shape the composer's end buttons share: round while the box is one
 * row, a rounded square once it's two (its `--picker-radius`).
 */
const squareClassName = cn(
    "ml-1 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--picker-radius,7px)] outline-none select-none",
    "transition-[color,background-color,opacity,scale,border-radius] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
    "active:scale-[0.96]"
);

/**
 * The composer's submit button: Send, or Stop while a turn runs and nothing
 * is typed. `busyCopy` names sending while a turn runs (Queue, Steer, …).
 */
export function SendButton({
    mode,
    disabled,
    busyCopy
}: {
    mode: SendMode;
    disabled: boolean;
    busyCopy?: { action: string; tooltip: string };
}) {
    const { label, icon: Icon } = MODES[mode];
    const busy = mode === "send" ? busyCopy : undefined;
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        key={mode}
                        type="submit"
                        aria-label={busy?.action ?? label}
                        disabled={disabled}
                        className={cn(
                            squareClassName,
                            "starting:opacity-0",
                            "bg-accent text-accent-fg hover:opacity-90",
                            "disabled:bg-hover disabled:text-muted disabled:hover:opacity-100 disabled:active:scale-100"
                        )}
                    >
                        <Icon className={mode === "stop" ? "size-3.5" : "size-4"} weight={mode === "stop" ? "fill" : "bold"} />
                    </button>
                }
            />
            <Tooltip.Content side="top" shortcut={mode === "stop" ? "Escape" : "Enter"}>
                {busy?.tooltip ?? label}
            </Tooltip.Content>
        </Tooltip>
    );
}

/** Stop beside Send, while a turn runs and a prompt is typed to queue. */
export function StopButton({ onStop }: { onStop: () => void }) {
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        aria-label="Stop"
                        onClick={onStop}
                        className={cn(squareClassName, "bg-raised text-text hover:bg-hover")}
                    >
                        <StopIcon className="size-3.5" weight="fill" />
                    </button>
                }
            />
            <Tooltip.Content side="top" shortcut="Escape">
                Stop
            </Tooltip.Content>
        </Tooltip>
    );
}
