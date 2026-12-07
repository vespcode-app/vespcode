import { useEffect } from "react";
import { ArrowClockwiseIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { HarnessId, UsageWindow } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import { HarnessMark } from "@/features/models/HarnessMark";
import type { Provider } from "@/features/providers/makeProvider";
import { settings, useSettingsStore } from "@/features/settings";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { agoLabel, useMinuteClock } from "@/lib/time";
import { Button, IconButton, Skeleton, Tooltip } from "@/ui";
import { RingKey } from "./RingKey";
import { claude } from "./store";
import {
    isShortWindow,
    PLAN_LABELS,
    resetsIn,
    ringPair,
    spanLabel,
    tightestWindow,
    TONE_TEXT,
    USAGE_FRESH_MS,
    usagePace,
    usageTone,
    whenLabel,
    windowParts
} from "./usage";
import { UsageBar } from "./UsageBar";

/**
 * A provider's plan usage at a glance: how much of each window is used, where
 * it's heading and when it resets. Signed out, it offers to sign in; after a
 * failed read it keeps the last numbers, muted. Once shown it reads the usage
 * again, unless that was just done.
 */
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
    const readAt = provider.useUsage((s) => s.readAt);
    const status = provider.useProvider((s) => s.status);
    const now = useMinuteClock();
    const account = status?.account;
    const signedOut = !windows && !!status?.installed && account?.loggedIn === false;

    useEffect(() => {
        void provider.refreshUsage({ maxAge: USAGE_FRESH_MS });
        if (!provider.useProvider.getState().status) void provider.refreshIfStale(USAGE_FRESH_MS);
    }, [provider]);

    return (
        <div className="flex flex-col gap-3">
            <div className="flex h-6 min-w-0 items-center gap-2">
                <HarnessMark harness={harness} className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-text">
                    {provider.name}
                    {account?.plan && (
                        <span className="ml-1.5 font-normal text-muted">{PLAN_LABELS[account.plan] ?? account.plan}</span>
                    )}
                </span>
                {windows && readAt !== undefined && (
                    <span className="shrink-0 text-[11px] text-muted tabular-nums">{agoLabel(readAt, now)}</span>
                )}
                {!signedOut && (
                    <IconButton
                        label="Refresh"
                        side="top"
                        disabled={loading}
                        onClick={() => void provider.refreshUsage()}
                    >
                        <ArrowClockwiseIcon className={cn("size-3.5", loading && "animate-spin")} />
                    </IconButton>
                )}
            </div>

            {windows ? (
                <Windows windows={windows} stale={!!error} now={now} />
            ) : signedOut ? (
                <SignIn provider={provider} />
            ) : (
                !error &&
                (windows === undefined ? <Loading /> : <p className="text-xs text-muted">{signedOutHint}</p>)
            )}

            {error && !signedOut && (
                <div className="flex items-center gap-3">
                    <p className="flex min-w-0 flex-1 items-start gap-1.5 text-[11px] leading-4 text-warning">
                        <WarningCircleIcon className="mt-0.5 size-3 shrink-0" />
                        <span className="min-w-0 break-words">{error}</span>
                    </p>
                    <Button variant="secondary" size="xs" loading={loading} onClick={() => void provider.refreshUsage()}>
                        Retry
                    </Button>
                </div>
            )}

            {!error && windows?.some((w) => w.used >= 1) && <RoomElsewhere harness={harness} />}
        </div>
    );
}

/** A row per window. Where every limit is some models' own (Antigravity's), they're grouped by model. */
function Windows({ windows, stale, now }: { windows: UsageWindow[]; stale: boolean; now: number }) {
    const style = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const pair = ringPair(windows, style);
    const row = (window: UsageWindow, name: string) => (
        <WindowRow
            key={window.label}
            window={window}
            name={name}
            ring={pair?.includes(window) && <RingKey style={style} lit={window === pair[0] ? "short" : "long"} />}
            stale={stale}
            now={now}
        />
    );
    if (windows.some((w) => !windowParts(w).scope)) return windows.map((w) => row(w, w.label));

    const scopes = [...new Set(windows.map((w) => windowParts(w).scope))];
    return scopes.map((scope) => (
        <section key={scope} className="flex flex-col gap-2 not-first:border-t not-first:border-border/80 not-first:pt-3">
            <h3 className="text-xs font-medium text-text">{scope}</h3>
            <div className="flex flex-col gap-3">
                {windows
                    .filter((w) => windowParts(w).scope === scope)
                    .sort((a, b) => Number(isShortWindow(b)) - Number(isShortWindow(a)))
                    .map((w) => row(w, windowParts(w).span))}
            </div>
        </section>
    ));
}

function WindowRow({
    window,
    name,
    ring,
    stale,
    now
}: {
    window: UsageWindow;
    name: string;
    ring: React.ReactNode;
    stale: boolean;
    now: number;
}) {
    return (
        <div className="flex flex-col gap-1.5 tabular-nums">
            <div className="flex items-center gap-2 text-xs">
                {ring}
                <span className="min-w-0 flex-1 truncate text-text">{name}</span>
                {window.used > 0 ? (
                    <span className="font-medium text-text">{percent(window.used)}</span>
                ) : (
                    <span className="text-muted">Unused</span>
                )}
            </div>
            <UsageBar window={window} now={now} stale={stale} />
            <Outlook window={window} now={now} stale={stale} />
        </div>
    );
}

/** The line under a bar: when it resets and how full it'll be, or that it runs out first. */
function Outlook({ window, now, stale }: { window: UsageWindow; now: number; stale: boolean }) {
    const reset = resetsIn(window.resetsAt, now);
    if (!window.resetsAt || !reset) return null;
    const resetsAt = Date.parse(window.resetsAt);
    const pace = stale ? undefined : usagePace(window, now);
    const tone = TONE_TEXT[usageTone(window, now)];

    if (window.used >= 1 && resetsAt > now) {
        const soon = resetsAt - now < 24 * 3_600_000;
        return (
            <Line className={stale ? undefined : tone}>
                <span>{`Back ${soon ? "at " : ""}${whenLabel(resetsAt, now)}`}</span>
                <span>in {spanLabel(resetsAt - now)}</span>
            </Line>
        );
    }
    if (pace?.runsOut) {
        return (
            <Line className={tone}>
                <span>Runs out around {whenLabel(pace.runsOut, now)}</span>
                <Tooltip content={reset} side="top">
                    <span>{spanLabel(resetsAt - pace.runsOut)} early</span>
                </Tooltip>
            </Line>
        );
    }
    return (
        <Line>
            <span>{reset}</span>
            {pace && <span>about {percent(pace.end)} by then</span>}
        </Line>
    );
}

function Line({ className = "text-muted", children }: { className?: string; children: React.ReactNode }) {
    return (
        <div className={cn("flex justify-between gap-2 text-[11px] leading-4 whitespace-nowrap", className)}>
            {children}
        </div>
    );
}

/** The rows to come: a label and a percentage over each bar, its reset under it. */
function Loading() {
    return (
        <Skeleton.Group label="Checking usage" className="flex flex-col gap-3">
            {[88, 64].map((width) => (
                <div key={width} className="flex flex-col gap-1.5">
                    <div className="flex h-4 items-center justify-between">
                        <Skeleton className="h-3 rounded-sm" style={{ width }} />
                        <Skeleton className="h-3 w-6 rounded-sm" />
                    </div>
                    <Skeleton className="h-1.5 rounded-xs" />
                    <div className="flex h-4 items-center">
                        <Skeleton className="h-2.5 w-24 rounded-sm" />
                    </div>
                </div>
            ))}
        </Skeleton.Group>
    );
}

/** Signs in in the browser. A sign-in that can end on a code to paste is finished in Settings, so that opens too. */
function SignIn({ provider }: { provider: Provider }) {
    const signingIn = provider.useProvider((s) => s.action) === "signing-in";
    const signIn = async () => {
        if (provider.actions.submitCode) settings.open("providers");
        await provider.actions.signIn();
        await provider.refreshUsage();
    };
    return (
        <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-xs text-muted">
                {signingIn ? "Finish signing in in your browser." : "Sign in to see your plan's limits."}
            </p>
            <Button size="xs" loading={signingIn} onClick={() => void signIn()}>
                Sign in
            </Button>
        </div>
    );
}

/** At a limit: how much the other agents have left, for those whose usage is known. */
function RoomElsewhere({ harness }: { harness: HarnessId }) {
    const known = [
        { id: "claude", name: claude.name, top: tightestWindow(claude.useUsage((s) => s.windows)) },
        { id: "codex", name: codex.name, top: tightestWindow(codex.useUsage((s) => s.windows)) },
        { id: "antigravity", name: antigravity.name, top: tightestWindow(antigravity.useUsage((s) => s.windows)) },
        { id: "grok", name: grok.name, top: tightestWindow(grok.useUsage((s) => s.windows)) }
    ] as const;
    const others = known.flatMap(({ id, name, top }) =>
        id !== harness && top && top.used < 0.9 ? [{ id, name, top }] : []
    );
    if (!others.length) return null;
    return (
        <div className="-mx-3 -mb-3 flex h-9 items-center gap-3 border-t border-border/80 px-3 text-xs text-muted tabular-nums">
            <span className="min-w-0 flex-1 truncate">Room left elsewhere</span>
            {others.map(({ id, name, top }) => (
                <Tooltip key={id} content={`${name}, ${top.label}`} side="top">
                    <span className="flex shrink-0 items-center gap-1.5 text-text">
                        <HarnessMark harness={id} className="size-3.5" />
                        {percent(1 - top.used)}
                    </span>
                </Tooltip>
            ))}
        </div>
    );
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
