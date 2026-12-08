import type { ReactNode } from "react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { Switch } from "@/ui";
import { matchesQuery, splitMatches, useSettingsQuery } from "./search";
import type { SettingHandle } from "./store";

/** The hairline between a section's rows; none above the first. */
const ROW_DIVIDER = "not-first:border-t not-first:border-border/80";

/** Marks each query word inside `text`. */
function Highlight({ text }: { text: string }) {
    const query = useSettingsQuery();
    if (!query) return <>{text}</>;

    return (
        <>
            {splitMatches(text, query).map((part, index) =>
                index % 2 === 1 ? (
                    <mark key={index} className="rounded-xs bg-warning/25 text-text">
                        {part}
                    </mark>
                ) : (
                    part
                )
            )}
        </>
    );
}

/**
 * A titled group of rows: a small muted heading over a flat list split by
 * hairlines. When search hides every row inside, the `:has()` rule hides the
 * section too, so no empty heading is left behind.
 */
export function SettingsSection({
    title,
    action,
    children
}: {
    title?: ReactNode;
    /** Beside the title, on the right. */
    action?: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className="flex flex-col [&:not(:has([data-setting-row]))]:hidden">
            {(title || action) && <SettingsHeading action={action}>{title}</SettingsHeading>}
            <div className="flex flex-col">{children}</div>
        </section>
    );
}

/** A section's heading: `text-xs` muted, with an optional action on the right. */
export function SettingsHeading({ action, children }: { action?: ReactNode; children?: ReactNode }) {
    return (
        <div className="flex h-7 items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate text-xs font-medium text-muted">{children}</h3>
            {action}
        </div>
    );
}

/**
 * One setting: label and description on the left, control on the right.
 * Pass `setting` (from `useSetting`) to get the modified dot, which turns
 * into a reset button when hovered; `keywords` widens search without
 * cluttering the label.
 */
export function SettingRow({
    label,
    labelContent,
    description,
    keywords,
    setting,
    control,
    controlClassName
}: {
    label: string;
    /** Shown in place of `label`, which still names the row for search and reset. */
    labelContent?: ReactNode;
    /** A short phrase, no full stop. */
    description?: ReactNode;
    keywords?: string;
    setting?: SettingHandle;
    control: ReactNode;
    controlClassName?: string;
}) {
    const query = useSettingsQuery();
    const plainDescription = typeof description === "string" ? description : undefined;
    if (!matchesQuery(query, label, plainDescription, keywords)) return null;

    const modified = setting?.modified ?? false;

    return (
        <div
            data-setting-row
            data-modified={modified || undefined}
            className={cn(
                "relative flex min-h-13 items-center justify-between gap-x-8 py-2.5",
                ROW_DIVIDER
            )}
        >
            <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex items-center gap-1.5">
                    <span className="text-[13px] leading-5 text-text">
                        {labelContent ?? <Highlight text={label} />}
                    </span>
                    {modified && setting && <ResetMarker label={label} onReset={setting.reset} />}
                </div>
                {description && (
                    <span className="text-xs leading-4 text-pretty text-muted">
                        {typeof description === "string" ? (
                            <Highlight text={description} />
                        ) : (
                            description
                        )}
                    </span>
                )}
            </div>

            <div className={cn("flex w-48 shrink-0 items-center justify-end", controlClassName)}>
                {control}
            </div>
        </div>
    );
}

/** A `SettingRow` whose control is a switch bound to `setting`. */
export function SwitchRow({
    setting,
    "aria-label": ariaLabel,
    ...row
}: Omit<Parameters<typeof SettingRow>[0], "control" | "setting"> & {
    setting: SettingHandle & { value: boolean; set: (value: boolean) => void };
    /** The switch's name, when the label alone doesn't say it. */
    "aria-label"?: string;
}) {
    return (
        <SettingRow
            {...row}
            setting={setting}
            control={
                <Switch
                    checked={setting.value}
                    onCheckedChange={setting.set}
                    aria-label={ariaLabel ?? row.label}
                />
            }
        />
    );
}

/** "Changed from default": a dot that becomes a reset arrow under the pointer. */
function ResetMarker({ label, onReset }: { label: string; onReset: () => void }) {
    return (
        <button
            type="button"
            aria-label={`Reset ${label} to default`}
            onClick={onReset}
            className="group/reset relative inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted hover:text-text focus-visible:text-text"
        >
            <span className="size-1.5 rounded-full bg-accent transition-[opacity,scale] duration-150 group-hover/reset:scale-0 group-hover/reset:opacity-0 group-focus-visible/reset:scale-0 group-focus-visible/reset:opacity-0" />
            <ArrowCounterClockwiseIcon
                weight="bold"
                className="absolute size-3 scale-50 opacity-0 transition-[opacity,scale] duration-150 group-hover/reset:scale-100 group-hover/reset:opacity-100 group-focus-visible/reset:scale-100 group-focus-visible/reset:opacity-100"
            />
        </button>
    );
}
