import { useEffect, useState } from "react";
import { ArrowClockwiseIcon, ArrowSquareOutIcon } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { HarnessId } from "@/proto";
import { PLAN_LABELS, resetsIn, USAGE_FRESH_MS } from "@/features/claude/usage";
import { UsageBar } from "@/features/claude/UsageBar";
import { availableUpdate, type Provider } from "@/features/providers/makeProvider";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { isTauri } from "@/lib/platform";
import { useMinuteClock } from "@/lib/time";
import { Button, IconButton, Input, Skeleton } from "@/ui";
import { SettingRow, SettingsSection, SwitchRow } from "../SettingsSection";
import { useSetting } from "../store";

/**
 * Who is signed in, with sign in / sign out. Signing in opens the browser;
 * should it not, the page it names finishes it (for Claude, by showing a
 * code to paste here).
 */
export function AccountSection({ provider, label }: { provider: Provider; label: string }) {
    const status = provider.useProvider((s) => s.status);
    const action = provider.useProvider((s) => s.action);
    const signIn = provider.useProvider((s) => s.signIn);
    const { actions } = provider;
    const [code, setCode] = useState("");
    if (!status?.installed) return null;
    const account = status.account;
    // Personal accounts get an auto-named "<email>'s Organization"; only show a real one.
    const org = account?.organization && account.organization !== `${account.email}'s Organization` ? account.organization : null;
    const line = account?.loggedIn
        ? [account.email, account.plan && `${PLAN_LABELS[account.plan] ?? account.plan} plan`, org]
              .filter(Boolean)
              .join(" · ") || "Signed in"
        : (status.error && !account ? status.error : "Signed out");

    return (
        <SettingsSection title="Account">
            <SettingRow
                label={label}
                keywords="sign in sign out login logout account email plan subscription"
                description={line}
                controlClassName="w-auto"
                control={
                    account?.loggedIn ? (
                        <Button
                            variant="secondary"
                            size="sm"
                            loading={action === "signing-out"}
                            onClick={() => void actions.signOut()}
                        >
                            Sign out
                        </Button>
                    ) : (
                        <Button size="sm" loading={action === "signing-in"} onClick={() => void actions.signIn()}>
                            Sign in
                        </Button>
                    )
                }
            />
            {/* The row above, carried on while the sign-in waits on the browser. */}
            {signIn && (
                <div data-setting-row className="flex flex-col gap-2 pb-3">
                    <span className="text-xs text-pretty text-muted">
                        {actions.submitCode
                            ? "Finish signing in in your browser. If it didn't open, open the sign-in page and paste the code it shows."
                            : "Finish signing in in your browser. If it didn't open, open the sign-in page."}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => (isTauri ? void openUrl(signIn.url) : window.open(signIn.url, "_blank"))}
                        >
                            <ArrowSquareOutIcon />
                            Open page
                        </Button>
                        {actions.submitCode && (
                            <>
                                <Input
                                    size="xs"
                                    value={code}
                                    placeholder="Paste the code"
                                    aria-label="Sign-in code"
                                    onChange={(e) => setCode(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" && code.trim()) void actions.submitCode?.(code);
                                    }}
                                    className="flex-1"
                                />
                                <Button size="xs" disabled={!code.trim()} onClick={() => void actions.submitCode?.(code)}>
                                    Submit
                                </Button>
                            </>
                        )}
                        <Button variant="ghost" size="xs" className="ml-auto" onClick={actions.cancelSignIn}>
                            Cancel
                        </Button>
                    </div>
                </div>
            )}
        </SettingsSection>
    );
}

/** Where the CLI is and which version, with an update when npm has a newer one. */
export function LocationRow({ provider }: { provider: Provider }) {
    const state = provider.useProvider();
    const { status, latest, action } = state;
    const newer = availableUpdate(state);
    return (
        <SettingRow
            label="Location"
            keywords="cli version install update path location"
            description={
                !status
                    ? "Checking…"
                    : !status.installed
                      ? "Not installed"
                      : [status.version && `v${status.version}`, status.path].filter(Boolean).join(" · ")
            }
            controlClassName="w-auto"
            control={
                newer ? (
                    <Button size="sm" loading={action === "updating"} onClick={() => void provider.actions.update()}>
                        Update to v{newer}
                    </Button>
                ) : (
                    <span className="text-xs text-muted">{status?.installed && latest ? "Up to date" : ""}</span>
                )
            }
        />
    );
}

/**
 * How much of the plan's limits is used: one bar per window, and whether
 * the dock shows it (`dock`: whose setting that is).
 */
export function UsageSection({
    provider,
    signedOutHint,
    dock
}: {
    provider: Provider;
    signedOutHint: string;
    dock: HarnessId;
}) {
    const read = provider.useUsage((s) => s.windows);
    const failed = provider.useUsage((s) => s.error);
    const usage = holdLoading("usage") ? undefined : read;
    const error = holdLoading("usage") ? undefined : failed;
    const loading = provider.useUsage((s) => s.loading);
    const { refreshUsage } = provider;
    const now = useMinuteClock();
    useEffect(() => {
        void refreshUsage({ maxAge: USAGE_FRESH_MS });
    }, [refreshUsage]);
    const load = () => refreshUsage();

    return (
        <SettingsSection
            title="Plan usage"
            action={
                <IconButton
                    label="Refresh usage"
                    tooltip="Refresh"
                    side="top"
                    disabled={loading}
                    aria-busy={loading || undefined}
                    onClick={() => void load()}
                >
                    <ArrowClockwiseIcon className={cn("size-3.5", loading && "animate-spin")} />
                </IconButton>
            }
        >
            {error || usage === null ? (
                <SettingRow
                    label="Usage"
                    keywords="usage limits rate plan session weekly"
                    description={error ?? signedOutHint}
                    control={null}
                />
            ) : usage === undefined ? (
                // The windows to come, a row each.
                [96, 72].map((width) => (
                    <SettingRow
                        key={width}
                        label="Usage"
                        keywords="usage limits rate plan session weekly"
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
                ))
            ) : (
                usage.map((window) => {
                    const percent = Math.round(window.used * 100);
                    return (
                        <SettingRow
                            key={window.label}
                            label={window.label}
                            keywords="usage limits rate plan session weekly"
                            description={resetsIn(window.resetsAt, now)}
                            controlClassName="w-56 gap-2.5"
                            control={
                                <>
                                    <UsageBar window={window} now={now} className="flex-1" />
                                    <span className="w-9 text-right text-xs text-muted tabular-nums">{percent}%</span>
                                </>
                            }
                        />
                    );
                })
            )}
            <DockRow section={dock} />
        </SettingsSection>
    );
}

function DockRow({ section }: { section: HarnessId }) {
    const inDock = useSetting(section, "showUsageInDock");
    return (
        <SwitchRow
            label="Show in dock"
            description="A ring above Settings; rest on it for every limit"
            keywords="usage dock ring sidebar limits plan show"
            setting={inDock}
        />
    );
}
