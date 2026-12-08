import { useEffect } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { CaretUpDownIcon, CheckIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { Skeleton } from "@/ui";
import { cssFontFamily, fontChoices, useFontsStore } from "./store";

/** `name`'s face, falling back to `fallback` (an empty name is the fallback itself). */
const fontStyle = (name: string, fallback: string) => ({
    fontFamily: name ? `${cssFontFamily(name)}, ${fallback}` : fallback
});

/**
 * A default and every installed family, each shown in its own face. Styled
 * like `Select`, with a search on top: there can be hundreds. The defaults are
 * the bundled and system fonts, or with `empty` an empty value shown under that label.
 */
export function FontPicker({
    value,
    onChange,
    label = "Interface font",
    fallback = "var(--font-sans)",
    empty
}: {
    value: string;
    onChange: (name: string) => void;
    /** The trigger's and popup's accessible name. */
    label?: string;
    /** The CSS family each face falls back to. */
    fallback?: string;
    /** The empty value's label; set, it's the default choice. */
    empty?: string;
}) {
    const installed = useFontsStore((s) => s.installed);
    const load = useFontsStore((s) => s.load);

    useEffect(() => {
        void load();
    }, [load]);

    const loading = holdLoading("fonts") || installed === null;
    const choices = fontChoices((loading ? null : installed) ?? [], value, empty === undefined ? undefined : [""]);
    const nameOf = (name: string) => name || (empty ?? "");

    return (
        <Combobox.Root
            items={choices}
            value={value}
            onValueChange={(next) => {
                if (typeof next === "string") onChange(next);
            }}
            itemToStringLabel={nameOf}
            autoHighlight
        >
            <Combobox.Trigger
                aria-label={label}
                className={cn(
                    "flex h-8 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-transparent pr-2 pl-2.5 text-left text-[13px] text-text outline-none select-none",
                    "transition-[border-color] duration-150 ease-out focus-visible:border-muted/60 data-popup-open:border-muted/60",
                    "data-disabled:cursor-not-allowed data-disabled:opacity-50"
                )}
            >
                <span className="min-w-0 flex-1 truncate" style={fontStyle(value, fallback)}>
                    {nameOf(value)}
                </span>
                <CaretUpDownIcon className="size-3.5 shrink-0 text-muted" />
            </Combobox.Trigger>

            <Combobox.Portal>
                <Combobox.Positioner align="start" sideOffset={4} collisionPadding={8} className="outline-none">
                    <Combobox.Popup
                        aria-label={label}
                        className={cn(
                            "flex max-h-[min(22rem,var(--available-height))] w-(--anchor-width) min-w-56 flex-col overflow-hidden rounded-lg border border-border bg-surface text-text shadow-lg shadow-shadow/25 outline-none",
                            "origin-(--transform-origin) transition-[opacity,scale] duration-150 ease-out",
                            "data-starting-style:scale-[0.98] data-starting-style:opacity-0",
                            "data-ending-style:scale-[0.98] data-ending-style:opacity-0"
                        )}
                    >
                        <label className="flex h-8 shrink-0 items-center gap-2 border-b border-border/80 px-2.5">
                            <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted" />
                            <Combobox.Input
                                placeholder="Search fonts…"
                                className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
                            />
                        </label>
                        <Combobox.Empty className="px-3 py-2 text-[13px] text-muted empty:hidden">
                            {loading ? null : "No fonts match"}
                        </Combobox.Empty>
                        <Combobox.List className="min-h-0 flex-1 scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:hidden">
                            {(name: string) => (
                                <Combobox.Item
                                    key={name || "(default)"}
                                    value={name}
                                    className={cn(
                                        "relative flex h-7 cursor-pointer items-center gap-2 rounded-md pr-8 pl-2 text-[13px] text-text outline-none select-none",
                                        "data-highlighted:bg-hover",
                                        // Rows far off screen skip layout, so hundreds of fonts stay cheap.
                                        "[contain-intrinsic-size:auto_1.75rem] [content-visibility:auto]"
                                    )}
                                >
                                    <span className="min-w-0 flex-1 truncate" style={fontStyle(name, fallback)}>
                                        {nameOf(name)}
                                    </span>
                                    <Combobox.ItemIndicator className="absolute right-2 flex size-4 items-center justify-center">
                                        <CheckIcon className="size-3.5" />
                                    </Combobox.ItemIndicator>
                                </Combobox.Item>
                            )}
                        </Combobox.List>
                        {loading && (
                            // The installed families to come, under the defaults.
                            <Skeleton.Group label="Loading fonts" className="shrink-0 px-1 pb-1">
                                {[96, 132, 74, 112].map((width) => (
                                    <div key={width} className="flex h-7 items-center pl-2">
                                        <Skeleton className="h-3 rounded-sm" style={{ width }} />
                                    </div>
                                ))}
                            </Skeleton.Group>
                        )}
                    </Combobox.Popup>
                </Combobox.Positioner>
            </Combobox.Portal>
        </Combobox.Root>
    );
}
