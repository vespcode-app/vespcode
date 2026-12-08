import { useEffect } from "react";
import { ArrowClockwiseIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { HarnessId, UsageWindow } from "@/proto";
import { RingKey } from "@/features/claude/RingKey";
import {
    knownRingStyle,
    PLAN_LABELS,
    resetsIn,
    ringPair,
    shownWindows,
    spanLabel,
    USAGE_FRESH_MS,
    usagePace,
    whenLabel
} from "@/features/claude/usage";
import { UsageBar } from "@/features/claude/UsageBar";
import { HarnessMark } from "@/features/models/HarnessMark";
import type { Provider } from "@/features/providers/makeProvider";
import { PROVIDERS, USAGE_SIGNED_OUT_HINTS } from "@/features/providers/registry";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { agoLabel, useMinuteClock } from "@/lib/time";
import { Button, IconButton, Skeleton } from "@/ui";
import { OptionSelect } from "../OptionControls";
import { SettingRow, SettingsSection, SwitchRow } from "../SettingsSection";
import { settings, useSetting, useSettingsStore } from "../store";
import type { DockUsageStyle } from "../types";

const HARNESSES = Object.keys(PROVIDERS) as HarnessId[];

/**
 * Settings › Usage: each installed agent's plan limits, then the dock: how
 * its rings look and whose usage it shows.
 */
export function UsagePage() {
    useEffect(() => {
        for (const harness of HARNESSES) void PROVIDERS[harness].refreshIfStale(USAGE_FRESH_MS);
    }, []);
    return (
        <>
            {HARNESSES.map((harness) => (
                <PlanSection key={harness} harness={harness} />
            ))}
            <DockSection />
        </>
    );
}

const KEYWORDS = "usage limits rate plan session weekly quota";

/** A provider's plan: a bar per window, with where it's heading; hidden while its CLI isn't installed. */
function PlanSection({ harness }: { harness: HarnessId }) {
    const provider = PROVIDERS[harness];
    const status = provider.useProvider((s) => s.status);
    const read = provider.useUsage((s) => s.windows);
    const failed = provider.useUsage((s) => s.error);
    const windows = holdLoading("usage") ? undefined : read;
    const error = holdLoading("usage") ? undefined : failed;
    const loading = provider.useUsage((s) => s.loading);
    const readAt = provider.useUsage((s) => s.readAt);
    const style = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const inDock = useSettingsStore((s) => s.settings[harness].showUsageInDock);
    const now = useMinuteClock();
    const installed = status?.installed !== false;
    useEffect(() => {
        if (installed) void provider.refreshUsage({ maxAge: USAGE_FRESH_MS });
    }, [provider, installed]);
    if (!installed) return null;

    const account = status?.account;
    const plan = account?.loggedIn && account.plan ? (PLAN_LABELS[account.plan] ?? account.plan) : undefined;
    const signedOut = !windows && account?.loggedIn === false;
    const keywords = `${KEYWORDS} ${provider.name}`;
    const pair = inDock ? ringPair(windows, style) : undefined;

    return (
        <SettingsSection
            title={
                <span className="flex items-center gap-2">
                    <HarnessMark harness={harness} className="size-3.5 shrink-0" />
                    <span className="text-text">{provider.name}</span>
                    {plan && <span className="font-normal">{plan} plan</span>}
                </span>
            }
            action={
                <span className="flex items-center gap-1">
                    {windows && readAt !== undefined && (
                        <span className="text-[11px] text-muted tabular-nums">{agoLabel(readAt, now)}</span>
                    )}
                    {!signedOut && (
                        <IconButton
                            label={`Refresh ${provider.name} usage`}
                            tooltip="Refresh"
                            side="top"
                            disabled={loading}
                            aria-busy={loading || undefined}
                            onClick={() => void provider.refreshUsage()}
                        >
                            <ArrowClockwiseIcon className={cn("size-3.5", loading && "animate-spin")} />
                        </IconButton>
                    )}
                </span>
            }
        >
            {windows ? (
                windows.map((window) => (
                    <WindowRow
                        key={window.label}
                        window={window}
                        keywords={keywords}
                        ring={pair?.includes(window) && <RingKey style={style} lit={window === pair[0] ? "short" : "long"} />}
                        stale={!!error}
                        now={now}
                    />
                ))
            ) : signedOut ? (
                <SignInRow provider={provider} keywords={keywords} />
            ) : windows === null && !error ? (
                <SettingRow
                    label="Usage"
                    keywords={keywords}
                    description={USAGE_SIGNED_OUT_HINTS[harness]}
                    control={null}
                />
            ) : (
                !error && <LoadingRows keywords={keywords} />
            )}
            {error && (
                <SettingRow
                    label="Couldn't read the usage"
                    keywords={keywords}
                    labelContent={
                        <span className="flex items-center gap-1.5 text-warning">
                            <WarningCircleIcon className="size-3.5 shrink-0" />
                            {windows ? "Couldn't read the latest usage" : "Couldn't read the usage"}
                        </span>
                    }
                    description={error}
                    controlClassName="w-auto"
                    control={
                        <Button variant="secondary" size="sm" loading={loading} onClick={() => void provider.refreshUsage()}>
                            Retry
                        </Button>
                    }
                />
            )}
        </SettingsSection>
    );
}

function WindowRow({
    window,
    keywords,
    ring,
    stale,
    now
}: {
    window: UsageWindow;
    keywords: string;
    ring: React.ReactNode;
    stale: boolean;
    now: number;
}) {
    return (
        <SettingRow
            label={window.label}
            labelContent={
                ring ? (
                    <span className="flex items-center gap-2">
                        {ring}
                        {window.label}
                    </span>
                ) : undefined
            }
            keywords={keywords}
            description={outlook(window, now, stale)}
            controlClassName="w-56 gap-2.5"
            control={
                <>
                    <UsageBar window={window} now={now} stale={stale} className="flex-1" />
                    <span
                        className={cn(
                            "w-9 text-right text-xs tabular-nums",
                            window.used > 0 && !stale ? "text-text" : "text-muted"
                        )}
                    >
                        {percent(window.used)}
                    </span>
                </>
            }
        />
    );
}

/** Under a window's name: when it resets and how full it'll be by then, or that it runs out first. */
function outlook(window: UsageWindow, now: number, stale: boolean): string | undefined {
    const reset = resetsIn(window.resetsAt, now);
    if (!window.resetsAt || !reset) return reset;
    const at = Date.parse(window.resetsAt);
    if (window.used >= 1 && at > now) {
        const soon = at - now < 24 * 3_600_000;
        return `Used up · back ${soon ? "at " : ""}${whenLabel(at, now)}, in ${spanLabel(at - now)}`;
    }
    const pace = stale ? undefined : usagePace(window, now);
    if (pace?.runsOut) return `Runs out around ${whenLabel(pace.runsOut, now)}, ${spanLabel(at - pace.runsOut)} early`;
    return pace ? `${reset} · about ${percent(pace.end)} by then` : reset;
}

/** The windows to come, a row each. */
function LoadingRows({ keywords }: { keywords: string }) {
    return [96, 72].map((width) => (
        <SettingRow
            key={width}
            label="Usage"
            keywords={keywords}
            labelContent={
                <span role="status" aria-label="Checking usage" className="flex h-5 items-center">
                    <Skeleton className="h-3 rounded-sm" style={{ width }} />
                </span>
            }
            description={
                <span className="flex h-4 items-center">
                    <Skeleton className="h-2.5 w-28 rounded-sm" />
                </span>
            }
            controlClassName="w-56 gap-2.5"
            control={
                <>
                    <Skeleton className="h-1.5 flex-1 rounded-full" />
                    <span className="flex w-9 justify-end">
                        <Skeleton className="h-3 w-6 rounded-sm" />
                    </span>
                </>
            }
        />
    ));
}

/** Signed out: signs in in the browser. One that can end on a pasted code is finished on Providers, so that opens. */
function SignInRow({ provider, keywords }: { provider: Provider; keywords: string }) {
    const signingIn = provider.useProvider((s) => s.action) === "signing-in";
    const signIn = async () => {
        if (provider.actions.submitCode) settings.open("providers");
        await provider.actions.signIn();
        await provider.refreshUsage();
    };
    return (
        <SettingRow
            label="Not signed in"
            keywords={`${keywords} sign in login`}
            description={signingIn ? "Finish signing in in your browser" : "Sign in to see your plan's limits"}
            controlClassName="w-auto"
            control={
                <Button size="sm" loading={signingIn} onClick={() => void signIn()}>
                    Sign in
                </Button>
            }
        />
    );
}

const STYLES: { value: DockUsageStyle; label: string; hint: string }[] = [
    { value: "split", label: "Split", hint: "Session (5h) on the left half, week on the right" },
    { value: "concentric", label: "Nested", hint: "Session (5h) on the outer ring, week inside" },
    { value: "single", label: "Closest", hint: "One ring for whichever limit is closest" }
];

/** The dock's rings: how they're drawn, and whose. */
function DockSection() {
    const style = useSetting("appearance", "dockUsageStyle");
    const picked = knownRingStyle(style.value);
    const hint = STYLES.find((s) => s.value === picked)!.hint;

    return (
        <SettingsSection title="Dock">
            <SettingRow
                label="Ring style"
                description={hint}
                keywords="usage dock ring style split nested concentric single closest session weekly 5h week limits plan pace"
                setting={style}
                control={<OptionSelect options={STYLES} value={picked} onChange={style.set} label="Ring style" />}
            />
            {HARNESSES.map((harness) => (
                <DockRow key={harness} harness={harness} />
            ))}
        </SettingsSection>
    );
}

/** Whether the dock shows a provider's ring, with how its plan stands. */
function DockRow({ harness }: { harness: HarnessId }) {
    const provider = PROVIDERS[harness];
    const inDock = useSetting(harness, "showUsageInDock");
    const installed = provider.useProvider((s) => s.status?.installed);
    const windows = provider.useUsage((s) => s.windows);
    const style = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const { shown } = shownWindows(windows, style);
    const description =
        installed === false
            ? "Not installed"
            : shown.length
              ? shown.map((w) => `${w.label} ${percent(w.used)}`).join(" · ")
              : USAGE_SIGNED_OUT_HINTS[harness];

    return (
        <SwitchRow
            label={provider.name}
            labelContent={
                <span className="flex items-center gap-2">
                    <HarnessMark harness={harness} className="size-3.5 shrink-0" />
                    {provider.name}
                </span>
            }
            description={description}
            keywords="usage dock ring sidebar limits plan show add"
            aria-label={`Show ${provider.name} usage in the dock`}
            setting={inDock}
        />
    );
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
