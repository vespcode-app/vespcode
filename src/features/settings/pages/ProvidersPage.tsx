import { useEffect, useState } from "react";
import { ArrowClockwiseIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { HarnessId } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { claude } from "@/features/claude/store";
import { PLAN_LABELS } from "@/features/claude/usage";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import { HarnessMark } from "@/features/models";
import { availableUpdate, type Provider } from "@/features/providers/makeProvider";
import { cn } from "@/lib/cn";
import { Button, IconButton, Skeleton, Spinner, Tooltip } from "@/ui";
import { SettingsHeading } from "../SettingsSection";
import { AntigravitySettings } from "./AntigravitySettings";
import { ClaudeSettings } from "./ClaudeSettings";
import { CodexSettings } from "./CodexSettings";
import { GrokSettings } from "./GrokSettings";

type Tone = "success" | "warning" | "info" | "muted";

/** A state's 6px dot, and its words where they're the status (the header's line). */
const TONES: Record<Tone, { dot: string; text: string }> = {
    success: { dot: "bg-success", text: "text-success" },
    warning: { dot: "bg-warning", text: "text-warning" },
    info: { dot: "bg-info", text: "text-info" },
    muted: { dot: "bg-muted", text: "text-muted" }
};

type State = { label: string; tone: Tone; busy?: boolean };

/** A coding agent on the page: its provider, how it's named, and its settings. */
type Agent = {
    id: HarnessId;
    provider: Provider;
    /** The CLI's command, as the header names it. */
    cli: string;
    notInstalled: string;
    signedOut: string;
    Settings: () => React.ReactNode;
};

const AGENTS: Agent[] = [
    {
        id: "claude",
        provider: claude,
        cli: "claude",
        notInstalled: "Install the claude CLI, or point Installation › Claude binary at one",
        signedOut: "Sign in to start chats with Claude",
        Settings: ClaudeSettings
    },
    {
        id: "codex",
        provider: codex,
        cli: "codex",
        notInstalled: "Install the codex CLI to start chats with Codex",
        signedOut: "Sign in with ChatGPT to start chats with Codex",
        Settings: CodexSettings
    },
    {
        id: "antigravity",
        provider: antigravity,
        cli: "agy",
        notInstalled: "Install the Antigravity CLI (agy) to start chats with Antigravity",
        signedOut: "Sign in with Google to start chats with Antigravity",
        Settings: AntigravitySettings
    },
    {
        id: "grok",
        provider: grok,
        cli: "grok",
        notInstalled: "Install the Grok CLI (grok) to start chats with Grok",
        signedOut: "Sign in with Grok to start chats with Grok",
        Settings: GrokSettings
    }
];

const refreshAll = () => Promise.all(AGENTS.map((a) => a.provider.refresh()));

/** An agent's state in a word or two, most pressing first. */
function useAgentState(provider: Provider): State | undefined {
    const state = provider.useProvider();
    const { status, action } = state;
    if (action === "installing") return { label: "Installing…", tone: "info", busy: true };
    if (action === "updating") return { label: "Updating…", tone: "info", busy: true };
    if (action === "signing-in") return { label: "Signing in…", tone: "info", busy: true };
    if (action === "signing-out") return { label: "Signing out…", tone: "info", busy: true };
    if (!status) return undefined;
    if (!status.installed) return { label: "Not installed", tone: "muted" };
    if (status.account && !status.account.loggedIn) return { label: "Not signed in", tone: "warning" };
    if (availableUpdate(state)) return { label: "Update available", tone: "info" };
    return { label: "Ready", tone: "success" };
}

/**
 * Settings › Providers: the coding agents as a row of tabs on top, each
 * with its state at a glance; under it the picked one's header, with the one
 * thing to do next, and its settings.
 */
export function ProvidersPage() {
    const [picked, setPicked] = useState<HarnessId>("claude");
    const agent = AGENTS.find((a) => a.id === picked) ?? AGENTS[0];
    useEffect(() => {
        void refreshAll();
    }, []);

    return (
        <>
            <div className="flex flex-col gap-1">
                <SettingsHeading action={<RefreshButton />}>Coding agents</SettingsHeading>
                <div
                    role="tablist"
                    aria-label="Coding agents"
                    className="-mx-2.5 flex flex-wrap gap-0.5"
                >
                    {AGENTS.map((a) => (
                        <ProviderTab key={a.id} agent={a} selected={a.id === picked} onSelect={() => setPicked(a.id)} />
                    ))}
                </div>
            </div>
            <div role="tabpanel" className="flex flex-col gap-7">
                <ProviderHeader key={agent.id} agent={agent} />
                <agent.Settings />
            </div>
        </>
    );
}

function ProviderTab({ agent, selected, onSelect }: { agent: Agent; selected: boolean; onSelect: () => void }) {
    const state = useAgentState(agent.provider);
    const version = agent.provider.useProvider((s) => (s.status?.installed ? s.status.version : undefined));
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={onSelect}
                        className={cn(
                            "flex h-7 min-w-0 items-center gap-2 rounded-md px-2.5 text-[13px] outline-none",
                            "transition-colors duration-150",
                            selected
                                ? "bg-hover text-text"
                                : "text-muted hover:text-text focus-visible:bg-hover/60 focus-visible:text-text"
                        )}
                    >
                        <HarnessMark harness={agent.id} className="size-3.5 shrink-0" />
                        <span className="truncate">{agent.provider.name}</span>
                        {state?.busy ? (
                            <Spinner size="xs" aria-hidden className="size-2.5" />
                        ) : (
                            state &&
                            state.tone !== "muted" && (
                                <span
                                    aria-hidden
                                    className={cn("size-1.5 shrink-0 rounded-full", TONES[state.tone].dot)}
                                />
                            )
                        )}
                    </button>
                }
            />
            <Tooltip.Content side="bottom">
                {[state?.label ?? "Checking…", version && `v${version}`].filter(Boolean).join(" · ")}
            </Tooltip.Content>
        </Tooltip>
    );
}

function RefreshButton() {
    const [busy, setBusy] = useState(false);
    return (
        <IconButton
            label="Check for agents and updates"
            side="left"
            disabled={busy}
            onClick={() => {
                setBusy(true);
                void refreshAll().finally(() => setBusy(false));
            }}
        >
            <ArrowClockwiseIcon className={cn("size-3.5", busy && "animate-spin")} />
        </IconButton>
    );
}

/** The picked agent: name, state, what runs, and the one thing to do next. */
function ProviderHeader({ agent }: { agent: Agent }) {
    const { provider } = agent;
    const providerState = provider.useProvider();
    const { status, action } = providerState;
    const state = useAgentState(provider);
    const newer = availableUpdate(providerState);

    const summary = (() => {
        if (!status) return undefined;
        if (!status.installed) return agent.notInstalled;
        const account = status.account;
        const login = account?.loggedIn
            ? `Signed in${account.plan ? ` · ${PLAN_LABELS[account.plan] ?? account.plan} plan` : ""}`
            : account
              ? agent.signedOut
              : status.error
                ? "Couldn't check the login"
                : undefined;
        return [`${agent.cli} CLI`, status.version && `v${status.version}`, login].filter(Boolean).join(" · ");
    })();

    const next = (() => {
        if (!status) return null;
        if (!status.installed) {
            return (
                <Button size="sm" loading={action === "installing"} onClick={() => void provider.actions.install()}>
                    Install {provider.name}
                </Button>
            );
        }
        if (status.account && !status.account.loggedIn) {
            return (
                <Button size="sm" loading={action === "signing-in"} onClick={() => void provider.actions.signIn()}>
                    Sign in
                </Button>
            );
        }
        if (newer) {
            return (
                <Button size="sm" loading={action === "updating"} onClick={() => void provider.actions.update()}>
                    Update to v{newer}
                </Button>
            );
        }
        return null;
    })();

    return (
        <div className="flex flex-col gap-2 border-b border-border/80 pt-2 pb-4">
            <div className="flex min-h-8 items-center gap-3">
                <HarnessMark harness={agent.id} className="size-5 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                        <h3 className="truncate text-sm leading-5 font-medium text-text">{provider.name}</h3>
                        {state && (
                            <span
                                className={cn(
                                    "flex shrink-0 items-center gap-1.5 text-xs leading-4",
                                    TONES[state.tone].text
                                )}
                            >
                                {state.busy ? (
                                    <Spinner size="xs" aria-hidden className="text-current" />
                                ) : (
                                    <span aria-hidden className={cn("size-1.5 rounded-full", TONES[state.tone].dot)} />
                                )}
                                {state.label}
                            </span>
                        )}
                    </div>
                    {summary ? (
                        <p className="truncate text-xs leading-4 text-muted">{summary}</p>
                    ) : (
                        !status && <Skeleton className="my-0.5 h-3 w-40" />
                    )}
                </div>
                {next}
            </div>
            {status?.error && status.installed && (
                <p className="flex items-start gap-1.5 pl-8 text-xs leading-4 text-warning">
                    <WarningCircleIcon className="mt-0.5 size-3 shrink-0" />
                    <span className="min-w-0 break-words">{status.error}</span>
                </p>
            )}
        </div>
    );
}
