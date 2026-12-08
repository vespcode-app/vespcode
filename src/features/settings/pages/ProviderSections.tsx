import { useState } from "react";
import { ArrowSquareOutIcon } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { PLAN_LABELS } from "@/features/claude/usage";
import { availableUpdate, type Provider } from "@/features/providers/makeProvider";
import { isTauri } from "@/lib/platform";
import { Button, Input } from "@/ui";
import { SettingRow, SettingsSection } from "../SettingsSection";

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

