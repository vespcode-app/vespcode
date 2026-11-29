import type { ComponentType } from "react";
import { ArrowsClockwiseIcon, DotOutlineIcon, SparkleIcon, WrenchIcon, type IconProps } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { inlineCode, type ReleaseNotes } from "./parse";

const GROUP_ICONS: Record<string, [ComponentType<IconProps>, string]> = {
    new: [SparkleIcon, "text-accent"],
    added: [SparkleIcon, "text-accent"],
    fixed: [WrenchIcon, "text-success"],
    changed: [ArrowsClockwiseIcon, "text-info"]
};

/**
 * One release's notes, group by group. Each item keeps to one line unless
 * `wrap`, for narrow places.
 */
export function Notes({ notes, wrap, className }: { notes: ReleaseNotes; wrap?: boolean; className?: string }) {
    return (
        <div className={cn("flex flex-col gap-5", className)}>
            {notes.groups.map((group, i) => {
                const [Icon, tint] = GROUP_ICONS[group.title.toLowerCase()] ?? [DotOutlineIcon, "text-muted"];
                return (
                    <section key={i} className="flex flex-col gap-2">
                        {group.title && (
                            <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted">
                                <Icon weight="fill" className={cn("size-3.5", tint)} />
                                {group.title}
                            </h3>
                        )}
                        <ul className={cn("flex flex-col", wrap ? "gap-1.5" : "gap-1")}>
                            {group.items.map((item, j) => (
                                <li
                                    key={j}
                                    className={cn(
                                        // Text lines up with the heading's, the dot under its icon.
                                        "relative pl-5 text-sm leading-snug text-text/90",
                                        !wrap && "truncate",
                                        "before:absolute before:top-[0.55em] before:left-[0.3125rem] before:size-1 before:rounded-full before:bg-muted/50"
                                    )}
                                >
                                    <Inline text={item} />
                                </li>
                            ))}
                        </ul>
                    </section>
                );
            })}
        </div>
    );
}

function Inline({ text }: { text: string }) {
    return inlineCode(text).map((run, i) =>
        i % 2 ? (
            <code key={i} className="rounded-sm bg-raised px-1 py-px font-mono text-[0.85em] text-text">
                {run}
            </code>
        ) : (
            run
        )
    );
}
