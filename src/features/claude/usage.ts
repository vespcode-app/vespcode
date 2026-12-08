import type { UsageWindow } from "@/proto";
import type { DockUsageStyle } from "@/features/settings/types";

export { USAGE_FRESH_MS } from "@/features/providers/makeProvider";

/** The most-used window, which is the one closest to blocking. */
export function tightestWindow(windows: UsageWindow[] | null | undefined): UsageWindow | undefined {
    return windows?.reduce<UsageWindow | undefined>((top, w) => (!top || w.used > top.used ? w : top), undefined);
}

/** A window's span ("Week") and, for one that's only some models', which ("Fable"). */
export function windowParts(window: UsageWindow): { span: string; scope?: string } {
    const [span = "", scope] = window.label.split(" · ");
    return { span, scope };
}

/** Whether a window is shorter than a day ("Session", "5 hours"), going by its span. */
export function isShortWindow(window: UsageWindow): boolean {
    const { span } = windowParts(window);
    return span === "Session" || span === "Hour" || / (hours|minutes)$/.test(span);
}

/** A stored style as one there is: the dropped `twin` and `badge` (or anything else) read as the default. */
export function knownRingStyle(style: string): DockUsageStyle {
    return style === "single" || style === "concentric" ? style : "split";
}

/**
 * The windows the dock's two-window styles draw: the short one (the session)
 * and the long one (the week). None for one ring, or a plan with one kind.
 */
export function ringPair(
    windows: UsageWindow[] | null | undefined,
    style: DockUsageStyle
): readonly [UsageWindow, UsageWindow] | undefined {
    if (style === "single") return undefined;
    const short = tightestWindow(windows?.filter(isShortWindow));
    const long = tightestWindow(windows?.filter((w) => !isShortWindow(w)));
    return short && long && [short, long];
}

/**
 * What a style draws for `windows`: the two-window styles need a short and a
 * long window, so a plan with one kind gets one ring, for the most-used.
 */
export function shownWindows(
    windows: UsageWindow[] | null | undefined,
    style: DockUsageStyle
): { style: DockUsageStyle; shown: readonly UsageWindow[] } {
    const pair = ringPair(windows, style);
    if (pair) return { style: knownRingStyle(style), shown: pair };
    const top = tightestWindow(windows);
    return { style: "single", shown: top ? [top] : [] };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const SPANS: Record<string, number> = { Session: 5 * HOUR, Hour: HOUR, Day: DAY, Week: 7 * DAY, Month: 30 * DAY };
const UNITS: Record<string, number> = { minute: MINUTE, hour: HOUR, day: DAY };

/** How long a window runs, going by its span; undefined when that doesn't say. */
function spanMs(window: UsageWindow): number | undefined {
    const { span } = windowParts(window);
    const counted = /^(\d+) (minute|hour|day)s$/.exec(span);
    return counted ? Number(counted[1]) * UNITS[counted[2]!]! : SPANS[span];
}

/** Less of a window than this gone, and its pace is a guess. */
const PACE_FROM = 0.1;

export type UsagePace = {
    /** How much is used by the reset at the pace so far (past 1: it doesn't last). */
    end: number;
    /** When it runs out (ms), when that's before the reset. */
    runsOut?: number;
};

/**
 * Where a window is heading at its pace so far. Undefined while there's
 * nothing to go by: too early in it, nothing used, all used, or no reset time.
 */
export function usagePace(window: UsageWindow, now = Date.now()): UsagePace | undefined {
    const span = spanMs(window);
    const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
    if (!span || !Number.isFinite(resetsAt) || window.used <= 0 || window.used >= 1) return undefined;
    const gone = span - (resetsAt - now);
    if (gone < span * PACE_FROM || gone >= span) return undefined;
    const end = (window.used / gone) * span;
    return end > 1 ? { end, runsOut: now + (gone / window.used) * (1 - window.used) } : { end };
}

export type UsageTone = "danger" | "warning" | "accent";

/**
 * Bar and ring colour: amber for a window that runs out before it resets, red
 * once it's also past 90%, or all used; one that lasts is amber only past 90%.
 * With no pace to go by, amber past 70% and red past 90%.
 */
export function usageTone(window: UsageWindow, now = Date.now()): UsageTone {
    if (window.used >= 1) return "danger";
    const pace = usagePace(window, now);
    const nearly = window.used > 0.9;
    if (pace) return pace.runsOut ? (nearly ? "danger" : "warning") : nearly ? "warning" : "accent";
    return nearly ? "danger" : window.used > 0.7 ? "warning" : "accent";
}

const SPAN_NAMES: Record<string, string> = {
    Session: "session",
    Hour: "hourly",
    Day: "daily",
    Week: "weekly",
    Month: "monthly",
    Limit: ""
};

/** A window's limit, mid-sentence: "session limit", "weekly limit for Fable", "5-hour limit". */
export function limitName(window: UsageWindow): string {
    const { span, scope } = windowParts(window);
    const counted = /^(\d+) (day|hour|minute)s$/.exec(span);
    const name = counted ? `${counted[1]}-${counted[2]}` : (SPAN_NAMES[span] ?? span);
    return `${name && `${name} `}limit${scope ? ` for ${scope}` : ""}`;
}

/** "22m", "2h 5m", "3d". */
export function spanLabel(ms: number): string {
    const minutes = Math.max(1, Math.round(ms / MINUTE));
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
    return `${Math.round(minutes / 1440)}d`;
}

const clock = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const weekday = new Intl.DateTimeFormat("en", { weekday: "short" });
const date = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** A time to come: "22:34" within a day, "Sat 21:22" within a week, else "Dec 28". */
export function whenLabel(at: number, now = Date.now()): string {
    if (at - now < DAY) return clock.format(at);
    if (at - now > 7 * DAY + HOUR) return date.format(at);
    return `${weekday.format(at)} ${clock.format(at)}`;
}

/** "Resets in 2h 5m"; past a day, when: "Resets Sat 21:22". */
export function resetsIn(iso: string | undefined, now = Date.now()): string | undefined {
    if (!iso) return undefined;
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) return undefined;
    if (at <= now) return "Resets now";
    return at - now < DAY ? `Resets in ${spanLabel(at - now)}` : `Resets ${whenLabel(at, now)}`;
}

/** Plan names as the CLIs report them (Claude's and ChatGPT's). */
export const PLAN_LABELS: Record<string, string> = {
    free: "Free",
    plus: "Plus",
    pro: "Pro",
    max: "Max",
    team: "Team",
    business: "Business",
    edu: "Edu",
    enterprise: "Enterprise"
};

export const TONE_BG = { danger: "bg-danger", warning: "bg-warning", accent: "bg-muted" } as const;
export const TONE_TEXT = { danger: "text-danger", warning: "text-warning", accent: "text-muted" } as const;
