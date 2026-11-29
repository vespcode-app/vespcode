import { ArrowClockwiseIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { HarnessId, UsageWindow } from "@/proto";
import { HarnessMark } from "@/features/models/HarnessMark";
import type { Provider } from "@/features/providers/makeProvider";
import { cn } from "@/lib/cn";
import { agoLabel, useMinuteClock } from "@/lib/time";
import { holdLoading } from "@/lib/devLoading";
import { IconButton, Skeleton } from "@/ui";
import { PLAN_LABELS, resetsIn, TONE_BG, usageTone } from "./usage";

/** A provider's plan usage at a glance: one bar per window, when each resets, and when it was read. */
export function UsageCard({
    harness,
    provider,
    signedOutHint
}: {
    harness: HarnessId;
    provider: Provider;
    signedOutHint: string;
}) {
    const read = provider.useUsage((s) => s.windows);
    const failed = provider.useUsage((s) => s.error);
    const windows = holdLoading("usage") ? undefined : read;
    const error = holdLoading("usage") ? undefined : failed;
    const loading = provider.useUsage((s) => s.loading);
    const checkedAt = provider.useUsage((s) => s.checkedAt);
    const plan = provider.useProvider((s) => s.status?.account?.plan);
    const now = useMinuteClock();

    return (
        <div className="flex flex-col gap-3">
            <div className="flex min-w-0 items-center gap-2">
                <HarnessMark harness={harness} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text">{provider.name}</span>
                {plan && (
                    <span className="shrink-0 rounded-full bg-hover px-2 py-px text-[11px] leading-4 text-muted">
                        {PLAN_LABELS[plan] ?? plan}
                    </span>
                )}
                <IconButton label="Refresh" side="top" disabled={loading} onClick={() => void provider.refreshUsage()}>
                    <ArrowClockwiseIcon className={cn("size-3.5", loading && "animate-spin")} />
                </IconButton>
            </div>

            {windows ? (
                <div className="flex flex-col gap-3 border-t border-border pt-3">
                    {windows.map((window) => (
                        <UsageBar key={window.label} window={window} now={now} />
                    ))}
                </div>
            ) : windows === undefined ? (
                !error && (
                    // The bars to come: a label and a percentage over each, its reset under it.
                    <Skeleton.Group label="Checking usage" className="flex flex-col gap-3 border-t border-border pt-3">
                        {[88, 64].map((width) => (
                            <div key={width} className="flex flex-col gap-1.5">
                                <div className="flex h-4 items-center justify-between">
                                    <Skeleton className="h-3 rounded-sm" style={{ width }} />
                                    <Skeleton className="h-3 w-6 rounded-sm" />
                                </div>
                                <Skeleton className="h-1.5 rounded-full" />
                                <div className="flex h-4 items-center">
                                    <Skeleton className="h-2.5 w-24 rounded-sm" />
                                </div>
                            </div>
                        ))}
                    </Skeleton.Group>
                )
            ) : (
                !error && <p className="text-xs text-muted">{signedOutHint}</p>
            )}

            {error ? (
                <p className="flex items-start gap-1.5 text-[11px] leading-4 text-warning">
                    <WarningCircleIcon className="mt-px size-3 shrink-0" />
                    <span className="min-w-0 break-words">{error}</span>
                </p>
            ) : (
                checkedAt !== undefined &&
                windows && <p className="text-[11px] text-muted/75">Updated {agoLabel(checkedAt, now)}</p>
            )}
        </div>
    );
}

function UsageBar({ window, now }: { window: UsageWindow; now: number }) {
    const percent = Math.round(window.used * 100);
    const reset = resetsIn(window.resetsAt, now);
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-text/85">{window.label}</span>
                <span className="text-muted tabular-nums">{percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-border">
                <div
                    className={cn("h-full rounded-full transition-[width] duration-300", TONE_BG[usageTone(window.used)])}
                    style={{ width: `${Math.min(percent, 100)}%` }}
                />
            </div>
            {reset && <span className="text-[11px] text-muted/75">{reset}</span>}
        </div>
    );
}
