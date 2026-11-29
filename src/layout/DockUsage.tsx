import { useId } from "react";
import { PreviewCard } from "@base-ui/react/preview-card";
import type { HarnessId, UsageWindow } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { claude } from "@/features/claude/store";
import { UsageCard } from "@/features/claude/UsageCard";
import { isShortWindow, tightestWindow, TONE_TEXT, USAGE_FRESH_MS, usageTone } from "@/features/claude/usage";
import { codex } from "@/features/codex/store";
import { HarnessMark } from "@/features/models/HarnessMark";
import type { Provider } from "@/features/providers/makeProvider";
import { settings, useSettingsStore } from "@/features/settings";
import type { DockUsageStyle } from "@/features/settings/types";
import { cn } from "@/lib/cn";
import { iconButtonClassName } from "@/ui";
import { popupClassName } from "@/ui/chip";

/**
 * The plans' usage in the dock, for each provider Settings › Providers turns
 * it on for, drawn around its mark as `appearance.dockUsageStyle` says: the
 * short window (the 5h session) and the long one (the week) apart, or one
 * ring for the most-used window. Resting on it shows every window, a click
 * opens Providers.
 */
export function DockUsage({ side }: { side: "left" | "right" }) {
    const showClaude = useSettingsStore((s) => s.settings.claude.showUsageInDock);
    const showCodex = useSettingsStore((s) => s.settings.codex.showUsageInDock);
    const showAntigravity = useSettingsStore((s) => s.settings.antigravity.showUsageInDock);
    claude.useUsagePolling(showClaude);
    codex.useUsagePolling(showCodex);
    antigravity.useUsagePolling(showAntigravity);
    return (
        <>
            {showClaude && (
                <UsageButton
                    side={side}
                    harness="claude"
                    provider={claude}
                    signedOutHint="Shown for a Claude subscription login"
                />
            )}
            {showCodex && (
                <UsageButton side={side} harness="codex" provider={codex} signedOutHint="Shown for a ChatGPT login" />
            )}
            {showAntigravity && (
                <UsageButton
                    side={side}
                    harness="antigravity"
                    provider={antigravity}
                    signedOutHint="Shown for a Google account login"
                />
            )}
        </>
    );
}

function UsageButton({
    side,
    harness,
    provider,
    signedOutHint
}: {
    side: "left" | "right";
    harness: HarnessId;
    provider: Provider;
    signedOutHint: string;
}) {
    const chosen = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const windows = provider.useUsage((s) => s.windows);
    const top = tightestWindow(windows);
    const short = tightestWindow(windows?.filter(isShortWindow));
    const long = tightestWindow(windows?.filter((w) => !isShortWindow(w)));
    // The two-window styles need both; a plan with one kind gets one ring.
    const pair = chosen !== "single" && short && long ? ([short, long] as const) : undefined;
    const style = pair ? chosen : "single";
    const name = `${provider.name} usage`;
    const shown: readonly UsageWindow[] = pair ?? (top ? [top] : []);
    const label = shown.length ? `${name}: ${shown.map((w) => `${w.label} ${percent(w.used)}`).join(", ")}` : name;

    return (
        <PreviewCard.Root
            onOpenChange={(open) => {
                if (!open) return;
                void provider.refreshUsage({ maxAge: USAGE_FRESH_MS });
                if (!provider.useProvider.getState().status) void provider.refresh();
            }}
        >
            <PreviewCard.Trigger
                delay={200}
                closeDelay={150}
                render={
                    <button
                        type="button"
                        aria-label={label}
                        onClick={() => settings.open("providers")}
                        className={cn(iconButtonClassName, style === "twin" ? "h-11 w-8" : "size-8")}
                    />
                }
            >
                <UsageGlyph
                    style={style}
                    harness={harness}
                    session={pair?.[0].used ?? top?.used ?? 0}
                    week={pair?.[1].used ?? 0}
                />
            </PreviewCard.Trigger>
            <PreviewCard.Portal>
                <PreviewCard.Positioner side={side} align="end" sideOffset={10} collisionPadding={12}>
                    <PreviewCard.Popup className={cn(popupClassName, "w-72 p-3")}>
                        <UsageCard harness={harness} provider={provider} signedOutHint={signedOutHint} />
                    </PreviewCard.Popup>
                </PreviewCard.Positioner>
            </PreviewCard.Portal>
        </PreviewCard.Root>
    );
}

/** The mark with its rings; with `single`, `session` is the most-used window and `week` unused. */
function UsageGlyph({
    style,
    harness,
    session,
    week
}: {
    style: DockUsageStyle;
    harness: HarnessId;
    session: number;
    week: number;
}) {
    const maskId = `dock-usage${useId().replace(/[^\w-]/g, "")}`;
    switch (style) {
        case "split":
            return (
                <Frame harness={harness}>
                    <Meter d={arc(8, 8, 6.8, 99, 261)} fraction={session} width={1.1} />
                    <Meter d={arc(8, 8, 6.8, 279, 441)} fraction={week} width={1.1} />
                </Frame>
            );
        case "concentric":
            return (
                <Frame harness={harness} markClassName="size-[11px]">
                    <Meter d={circle(8, 8, 7)} fraction={session} width={1} />
                    <Meter d={circle(8, 8, 5.3)} fraction={week} width={1} />
                </Frame>
            );
        case "twin":
            return (
                <span className="flex flex-col items-center gap-[5px]">
                    <HarnessMark harness={harness} className="size-3.5" />
                    <svg viewBox="0 0 28 12" className="h-3 w-7" aria-hidden="true">
                        <Meter d={circle(6, 6, 4.6)} fraction={session} width={1.8} />
                        <Meter d={circle(22, 6, 4.6)} fraction={week} width={1.8} />
                    </svg>
                </span>
            );
        case "badge":
            return (
                <span className="relative size-8">
                    <svg viewBox="0 0 16 16" className="absolute inset-0 size-full" aria-hidden="true">
                        <mask id={maskId}>
                            <rect width="16" height="16" fill="white" />
                            <circle cx="12.75" cy="12.75" r="3.2" fill="black" />
                        </mask>
                        <g mask={`url(#${maskId})`}>
                            <Meter d={circle(7, 7, 5.8)} fraction={session} width={1} />
                        </g>
                        <Meter d={circle(12.75, 12.75, 2.2)} fraction={week} width={0.9} />
                    </svg>
                    <HarnessMark harness={harness} className="absolute top-2 left-2 size-3" />
                </span>
            );
        case "single":
            return (
                <Frame harness={harness}>
                    <Meter d={circle(8, 8, 6.8)} fraction={session} width={1.1} />
                </Frame>
            );
    }
}

/** The mark centred in a 32px box, with rings drawn on a 16-unit grid. */
function Frame({
    harness,
    markClassName = "size-3.5",
    children
}: {
    harness: HarnessId;
    markClassName?: string;
    children: React.ReactNode;
}) {
    return (
        <span className="relative flex size-8 items-center justify-center">
            <svg viewBox="0 0 16 16" className="absolute inset-0 size-full" aria-hidden="true">
                {children}
            </svg>
            <HarnessMark harness={harness} className={markClassName} />
        </span>
    );
}

/** A dim track along `d` and, over it, `fraction` of it in the window's tone. */
function Meter({ d, fraction, width }: { d: string; fraction: number; width: number }) {
    const filled = Math.min(fraction, 1);
    return (
        <g fill="none" strokeWidth={width} strokeLinecap="round">
            <path d={d} className="stroke-border" />
            {filled > 0 && (
                <path
                    d={d}
                    stroke="currentColor"
                    pathLength={1}
                    strokeDasharray={1}
                    strokeDashoffset={1 - filled}
                    className={cn("transition-[stroke-dashoffset] duration-300 ease-out", TONE_TEXT[usageTone(filled)])}
                />
            )}
        </g>
    );
}

const percent = (used: number) => `${Math.round(used * 100)}%`;

/** A point `degrees` clockwise from 3 o'clock. */
function at(cx: number, cy: number, r: number, degrees: number) {
    const rad = (degrees * Math.PI) / 180;
    return `${cx + r * Math.cos(rad)} ${cy + r * Math.sin(rad)}`;
}

/** An arc clockwise from `from` to `to` degrees (under a half turn). */
function arc(cx: number, cy: number, r: number, from: number, to: number) {
    return `M${at(cx, cy, r, from)}A${r} ${r} 0 0 1 ${at(cx, cy, r, to)}`;
}

/** A full circle, clockwise from 12 o'clock. */
function circle(cx: number, cy: number, r: number) {
    return `M${cx} ${cy - r}A${r} ${r} 0 1 1 ${cx} ${cy + r}A${r} ${r} 0 1 1 ${cx} ${cy - r}`;
}
