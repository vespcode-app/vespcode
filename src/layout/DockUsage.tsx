import { PreviewCard } from "@base-ui/react/preview-card";
import type { HarnessId } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { claude } from "@/features/claude/store";
import { UsageCard } from "@/features/claude/UsageCard";
import { shownWindows } from "@/features/claude/usage";
import { UsageGlyph } from "@/features/claude/UsageGlyph";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import { PROVIDERS, USAGE_SIGNED_OUT_HINTS } from "@/features/providers/registry";
import { settings, useSettingsStore } from "@/features/settings";
import { cn } from "@/lib/cn";
import { useMinuteClock } from "@/lib/time";
import { iconButtonClassName } from "@/ui";
import { popupClassName } from "@/ui/chip";

/**
 * The plans' usage in the dock, for each provider Settings › Usage turns it
 * on for, drawn around its mark as `appearance.dockUsageStyle` says (see
 * `UsageGlyph`). Resting on one shows every window, in a popover they share:
 * it slides from one to the next. A click opens Settings › Usage.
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
                                            signedOutHint={USAGE_SIGNED_OUT_HINTS[harness]}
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
    const style = useSettingsStore((s) => s.settings.appearance.dockUsageStyle);
    const windows = provider.useUsage((s) => s.windows);
    const stale = provider.useUsage((s) => !!s.error);
    const now = useMinuteClock();
    const { shown } = shownWindows(windows, style);
    const name = `${provider.name} usage`;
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
                    onClick={() => settings.open("usage")}
                    className={cn(iconButtonClassName, "size-7")}
                />
            }
        >
            <UsageGlyph style={style} harness={harness} windows={windows} stale={stale} now={now} />
        </PreviewCard.Trigger>
    );
}

const percent = (used: number) => `${Math.round(used * 100)}%`;
