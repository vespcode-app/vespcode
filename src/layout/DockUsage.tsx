import { useId } from "react";
import { PreviewCard } from "@base-ui/react/preview-card";
import type { HarnessId, UsageWindow } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { arc, circle } from "@/features/claude/ringPaths";
import { claude } from "@/features/claude/store";
import { ringPair, tightestWindow, TONE_TEXT, usageTone } from "@/features/claude/usage";
import { UsageCard } from "@/features/claude/UsageCard";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import { HarnessMark } from "@/features/models/HarnessMark";
import { PROVIDERS } from "@/features/providers/registry";
import { settings, useSettingsStore } from "@/features/settings";
import type { DockUsageStyle } from "@/features/settings/types";
import { cn } from "@/lib/cn";
import { useMinuteClock } from "@/lib/time";
import { iconButtonClassName } from "@/ui";
import { popupClassName } from "@/ui/chip";

const SIGNED_OUT_HINTS: Record<HarnessId, string> = {
    claude: "Shown for a Claude subscription login",
    codex: "Shown for a ChatGPT login",
    antigravity: "Shown for a Google account login",
    grok: "Shown for a Grok subscription login"
};

/**
 * The plans' usage in the dock, for each provider Settings › Providers turns
 * it on for, drawn around its mark as `appearance.dockUsageStyle` says: the
 * short window (the 5h session) and the long one (the week) apart, or one
 * ring for the most-used window. Resting on one shows every window, in a
 * popover they share: it slides from one to the next. A click opens Providers.
 */
export function DockUsage({ side }: { side: "left" | "right" }) {
    const showClaude = useSettingsStore((s) => s.settings.claude.showUsageInDock);
    const showCodex = useSettingsStore((s) => s.settings.codex.showUsageInDock);
    const showAntigravity = useSettingsStore((s) => s.settings.antigravity.showUsageInDock);
    const showGrok = useSettingsStore((s) => s.settings.grok.showUsageInDock);
    claude.useUsagePolling(showClaude);
    codex.useUsagePolling(showCodex);
    antigravity.useUsagePolling(showAntigravity);
    grok.useUsagePolling(showGrok);
    return (
        <PreviewCard.Root<HarnessId>>
            {({ payload: harness }) => (
                <>
                    {showClaude && <UsageButton harness="claude" />}
                    {showCodex && <UsageButton harness="codex" />}
                    {showAntigravity && <UsageButton harness="antigravity" />}
                    {showGrok && <UsageButton harness="grok" />}
                    <PreviewCard.Portal>
                        <PreviewCard.Positioner
                            side={side}
                            align="end"
                            sideOffset={10}
                            collisionPadding={12}
                            className={cn(
                                // Only on its way to the next one; otherwise it follows its content at once.
                                "has-data-transitioning:h-(--positioner-height) has-data-transitioning:transition-[top]",
                                "has-data-transitioning:duration-200 has-data-transitioning:ease-out",
                                "motion-reduce:transition-none!"
                            )}
                        >
                            <PreviewCard.Popup
                                className={cn(
                                    popupClassName,
                                    // On the left side Base UI takes it out of the flow, and the positioner would have no size.
                                    "relative! h-(--popup-height) w-72 transition-[opacity,scale,height] duration-200",
                                    "motion-reduce:transition-none"
                                )}
                            >
                                <PreviewCard.Viewport
                                    className={cn(
                                        "relative *:w-full *:p-3 *:transition-opacity *:duration-200",
                                        "*:data-starting-style:opacity-0 *:data-ending-style:opacity-0",
                                        "motion-reduce:*:transition-none"
                                    )}
                                >
                                    {harness && (
                                        <UsageCard
                                            key={harness}
                                            harness={harness}
                                            provider={PROVIDERS[harness]}
                                            signedOutHint={SIGNED_OUT_HINTS[harness]}
                                        />
                                    )}
                                </PreviewCard.Viewport>
                            </PreviewCard.Popup>
                        </PreviewCard.Positioner>
                    </PreviewCard.Portal>
                </>
            )}
        </PreviewCard.Root>
    );
}

function UsageButton({ harness }: { harness: HarnessId }) {
    const provider = PROVIDERS[harness];
    const chosen = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const windows = provider.useUsage((s) => s.windows);
    const stale = provider.useUsage((s) => !!s.error);
    const now = useMinuteClock();
    const top = tightestWindow(windows);
    // The two-window styles need both; a plan with one kind gets one ring.
    const pair = ringPair(windows, chosen);
    const style = pair ? chosen : "single";
    const name = `${provider.name} usage`;
    const shown: readonly UsageWindow[] = pair ?? (top ? [top] : []);
    const label = shown.length ? `${name}: ${shown.map((w) => `${w.label} ${percent(w.used)}`).join(", ")}` : name;

    return (
        <PreviewCard.Trigger<HarnessId>
            payload={harness}
            delay={200}
            closeDelay={150}
            render={
                <button
                    type="button"
                    aria-label={label}
                    onClick={() => settings.open("providers")}
                    className={cn(iconButtonClassName, style === "twin" ? "h-10 w-7" : "size-7")}
                />
            }
        >
            <UsageGlyph
                style={style}
                harness={harness}
                session={pair?.[0] ?? top}
                week={pair?.[1]}
                stale={stale}
                now={now}
            />
        </PreviewCard.Trigger>
    );
}

/**
 * The mark with its rings; with `single`, `session` is the most-used window
 * and `week` unused. `stale`: an old reading, muted.
 */
function UsageGlyph({
    style,
    harness,
    session,
    week,
    stale,
    now
}: {
    style: DockUsageStyle;
    harness: HarnessId;
    session: UsageWindow | undefined;
    week: UsageWindow | undefined;
    stale: boolean;
    now: number;
}) {
    const maskId = `dock-usage${useId().replace(/[^\w-]/g, "")}`;
    const meter = (window: UsageWindow | undefined, d: string, width: number) => (
        <Meter
            d={d}
            fraction={window?.used ?? 0}
            width={width}
            className={stale || !window ? "text-muted" : TONE_TEXT[usageTone(window, now)]}
        />
    );
    switch (style) {
        case "split":
            return (
                <Frame harness={harness}>
                    {meter(session, arc(8, 8, 6.8, 99, 261), 1.25)}
                    {meter(week, arc(8, 8, 6.8, 279, 441), 1.25)}
                </Frame>
            );
        case "concentric":
            return (
                <Frame harness={harness} markClassName="size-2.5">
                    {meter(session, circle(8, 8, 7), 1.15)}
                    {meter(week, circle(8, 8, 5.3), 1.15)}
                </Frame>
            );
        case "twin":
            return (
                <span className="flex flex-col items-center gap-1">
                    <HarnessMark harness={harness} className="size-3" />
                    <svg viewBox="0 0 28 12" className="h-3 w-7" aria-hidden="true">
                        {meter(session, circle(6, 6, 4.6), 1.8)}
                        {meter(week, circle(22, 6, 4.6), 1.8)}
                    </svg>
                </span>
            );
        case "badge":
            return (
                <span className="relative size-7">
                    <svg viewBox="0 0 16 16" className="absolute inset-0 size-full" aria-hidden="true">
                        <mask id={maskId}>
                            <rect width="16" height="16" fill="white" />
                            <circle cx="12.75" cy="12.75" r="3.2" fill="black" />
                        </mask>
                        <g mask={`url(#${maskId})`}>{meter(session, circle(7, 7, 5.8), 1.15)}</g>
                        {meter(week, circle(12.75, 12.75, 2.2), 1)}
                    </svg>
                    <HarnessMark harness={harness} className="absolute top-[6.25px] left-[6.25px] size-3" />
                </span>
            );
        case "single":
            return <Frame harness={harness}>{meter(session, circle(8, 8, 6.8), 1.25)}</Frame>;
    }
}

/** The mark centred in a 28px box (a dock button), with rings drawn on a 16-unit grid. */
function Frame({
    harness,
    markClassName = "size-3",
    children
}: {
    harness: HarnessId;
    markClassName?: string;
    children: React.ReactNode;
}) {
    return (
        <span className="relative flex size-7 items-center justify-center">
            <svg viewBox="0 0 16 16" className="absolute inset-0 size-full" aria-hidden="true">
                {children}
            </svg>
            <HarnessMark harness={harness} className={markClassName} />
        </span>
    );
}

/** A dim track along `d` and, over it, `fraction` of it in `className`'s colour. */
function Meter({ d, fraction, width, className }: { d: string; fraction: number; width: number; className: string }) {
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
                    className={cn("transition-[stroke-dashoffset] duration-300 ease-out", className)}
                />
            )}
        </g>
    );
}

const percent = (used: number) => `${Math.round(used * 100)}%`;
