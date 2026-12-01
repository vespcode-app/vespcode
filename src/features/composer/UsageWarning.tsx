import { XIcon } from "@phosphor-icons/react";
import { create } from "zustand";
import type { ChatConfig, Model, UsageWindow } from "@/proto";
import { limitName, resetsIn, tightestWindow, TONE_TEXT, usageTone } from "@/features/claude/usage";
import { harnessOf, resolveModel, useCatalog } from "@/features/models";
import type { Provider } from "@/features/providers/makeProvider";
import { PROVIDERS } from "@/features/providers/registry";
import { settings } from "@/features/settings";
import { useMinuteClock } from "@/lib/time";
import { IconButton, Ring } from "@/ui";
import { shelfRowClassName, shelfSectionClassName } from "./shelfClassNames";

/** How much of a window is used before the composer says so. */
const WARN_AT = 0.8;

type Level = "close" | "closer" | "reached";

const level = (used: number): Level => (used >= 1 ? "reached" : usageTone(used) === "danger" ? "closer" : "close");

/** Warnings closed with ✕, by window: gone until it resets or gets a level worse. */
const useDismissed = create<Record<string, true>>()(() => ({}));

/**
 * Whether a window counts against `model`. One for the whole plan ("Week")
 * always does; one for some models ("Week · Opus", "5 hours · Claude & GPT")
 * does when the model's name has every word of one of its names.
 */
function appliesTo(window: UsageWindow, model: Model | undefined): boolean {
    const scope = window.label.split(" · ")[1];
    if (!scope) return true;
    if (!model) return false;
    const name = `${model.id} ${model.label}`.toLowerCase();
    return scope.split("&").some((part) => {
        const words = part.toLowerCase().match(/[a-z]+/g) ?? [];
        return words.length > 0 && words.every((word) => name.includes(word));
    });
}

/**
 * A row on the composer's shelf once the plan the chat's model runs on is
 * close to a usage limit: which window, how full, and when it resets. Its
 * ring is amber from 80%, red past 90%. A click opens Settings › Providers; ✕ closes it until
 * the window resets or gets worse.
 */
export function UsageWarning({ config }: { config: ChatConfig }) {
    const harness = harnessOf(config);
    // Keyed: each provider has its own store behind the hooks.
    return <Warning key={harness} provider={PROVIDERS[harness]} model={resolveModel(useCatalog(harness), config)} />;
}

function Warning({ provider, model }: { provider: Provider; model: Model | undefined }) {
    provider.useUsagePolling(true);
    const windows = provider.useUsage((s) => s.windows);
    const now = useMinuteClock();
    const top = tightestWindow(windows?.filter((w) => appliesTo(w, model)));
    const key = top && `${provider.name}/${top.label}/${top.resetsAt ?? ""}/${level(top.used)}`;
    const dismissed = useDismissed((s) => !!key && key in s);
    // A window past its reset is stale until the next read.
    const over = !!top?.resetsAt && Date.parse(top.resetsAt) <= now;
    if (!top || !key || top.used < WARN_AT || dismissed || over) return null;

    const name = limitName(top);
    const text =
        top.used >= 1
            ? `${name[0]!.toUpperCase()}${name.slice(1)} reached`
            : `${Math.floor(top.used * 100)}% of ${name} used`;
    const reset = resetsIn(top.resetsAt, now);

    return (
        <div className={shelfSectionClassName}>
            <div role="status" className={shelfRowClassName}>
                <Ring fraction={top.used} className={TONE_TEXT[usageTone(top.used)]} />
                <button
                    type="button"
                    onClick={() => settings.open("providers")}
                    className="group/limit flex min-w-0 flex-1 items-baseline justify-between gap-3 rounded-sm text-left outline-none"
                >
                    <span className="truncate text-text tabular-nums group-hover/limit:underline group-focus-visible/limit:underline">
                        {text}
                    </span>
                    {reset && <span className="shrink-0 text-xs text-muted tabular-nums">{reset}</span>}
                </button>
                <IconButton label="Dismiss" side="top" onClick={() => useDismissed.setState({ [key]: true })}>
                    <XIcon className="size-3.5" />
                </IconButton>
            </div>
        </div>
    );
}
