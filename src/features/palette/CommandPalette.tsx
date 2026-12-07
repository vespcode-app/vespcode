import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { ShortcutKeys, useBinding, useShortcut, type ActionId } from "@/keybindings";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/platform";
import { Modal } from "@/ui";
import { usePaletteGroups, type PaletteItem } from "./items";
import { usePaletteStore } from "./store";

/** Whether a dialog is up: the palette stays away, as Escape would close both. */
const dialogOpen = () => document.querySelector('[data-slot="modal"][data-open]') !== null;

/**
 * Chats, commands, projects, settings, themes and the open folder's files by
 * name, on its shortcut (Mod+Shift+P by default). Closing it gives the focus
 * back, unless what was picked has taken it.
 */
export function CommandPalette() {
    const isOpen = usePaletteStore((s) => s.isOpen);
    const setOpen = usePaletteStore((s) => s.setOpen);

    useShortcut("commandPalette", () => {
        if (!isOpen && dialogOpen()) return false;
        setOpen(!isOpen);
    });

    return (
        <Modal open={isOpen} onOpenChange={setOpen}>
            <Modal.Content
                size="md"
                showCloseButton={false}
                // From a fixed top edge, so it doesn't jump as the list's length changes.
                className="mt-[8vh] max-h-[min(28rem,84%)] gap-0 self-start overflow-hidden rounded-lg p-0"
            >
                <Modal.Title className="sr-only">Command palette</Modal.Title>
                <Palette onClose={() => setOpen(false)} />
            </Modal.Content>
        </Modal>
    );
}

/** Whether a press asks for a tab of its own. */
const wantsTab = (event: KeyboardEvent | MouseEvent) => (isMac ? event.metaKey : event.ctrlKey);

function Palette({ onClose }: { onClose: () => void }) {
    const [query, setQuery] = useState("");
    const [picked, setPicked] = useState(0);
    const groups = usePaletteGroups(query.trim());
    const items = groups.flatMap((group) => group.items);
    // The list can get shorter by itself (a chat deleted meanwhile).
    const highlighted = Math.min(picked, items.length - 1);
    const current = items[highlighted];
    const listRef = useRef<HTMLDivElement>(null);
    const id = useId();
    const rowId = (index: number) => `${id}-${index}`;

    useEffect(() => {
        const list = listRef.current;
        // All the way up for the first, so its group's title shows.
        if (highlighted <= 0) list?.scrollTo({ top: 0 });
        else list?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView({ block: "nearest" });
    }, [highlighted, query]);

    const run = (item: PaletteItem, inTab: boolean) => {
        onClose();
        if (inTab && item.runInTab) item.runInTab();
        else item.run();
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing) return;
        const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (step && items.length) {
            event.preventDefault();
            setPicked((highlighted + step + items.length) % items.length);
        } else if (event.key === "Enter") {
            event.preventDefault();
            // Held down from what opened it, it would run the first row.
            if (current && !event.repeat) run(current, wantsTab(event));
        }
    };

    // Each group's first row's place among all rows.
    const starts = groups.map((_, i) => groups.slice(0, i).reduce((sum, group) => sum + group.items.length, 0));

    return (
        <>
            <label className="flex h-11 shrink-0 cursor-text items-center gap-2.5 border-b border-border/80 px-3.5">
                <MagnifyingGlassIcon className="size-4 shrink-0 text-muted" />
                <input
                    type="text"
                    role="combobox"
                    aria-label="Search chats, commands, files and settings"
                    aria-expanded
                    aria-controls={`${id}-list`}
                    aria-activedescendant={current && rowId(highlighted)}
                    aria-autocomplete="list"
                    value={query}
                    placeholder="Search chats, commands, files…"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setPicked(0);
                    }}
                    onKeyDown={onKeyDown}
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
                />
            </label>

            <div
                ref={listRef}
                id={`${id}-list`}
                role="listbox"
                aria-label="Results"
                className="flex min-h-0 flex-1 scroll-py-1 flex-col gap-1 overflow-y-auto overscroll-contain p-1"
            >
                {groups.map((group, g) => (
                    <div key={group.id} role="group" aria-label={group.title}>
                        <div aria-hidden className="px-2 pt-1.5 pb-1 text-[11px] text-muted select-none">
                            {group.title}
                        </div>
                        {group.items.map((item, i) => {
                            const index = starts[g]! + i;
                            return (
                                <Row
                                    key={item.id}
                                    id={rowId(index)}
                                    index={index}
                                    item={item}
                                    highlighted={index === highlighted}
                                    onHighlight={() => setPicked(index)}
                                    onPick={(event) => run(item, wantsTab(event))}
                                />
                            );
                        })}
                    </div>
                ))}
                {items.length === 0 && <p className="py-8 text-center text-[13px] text-muted">Nothing matches</p>}
            </div>

            <div
                aria-hidden
                className="flex h-8 shrink-0 items-center gap-4 border-t border-border/80 px-3.5 text-[11px] text-muted select-none"
            >
                <Hint keys="Enter" label="Run" />
                {current?.runInTab && <Hint keys="Mod+Enter" label="Open in its own tab" />}
                <Hint keys="Escape" label="Close" className="ml-auto" />
            </div>
        </>
    );
}

function Hint({ keys, label, className }: { keys: string; label: string; className?: string }) {
    return (
        <span className={cn("flex items-center gap-1.5", className)}>
            <ShortcutKeys shortcut={keys} variant="plain" className="text-text" />
            {label}
        </span>
    );
}

/** The pointer highlights it as it moves, not as the list scrolls under it. */
function Row({
    id,
    index,
    item,
    highlighted,
    onHighlight,
    onPick
}: {
    id: string;
    index: number;
    item: PaletteItem;
    highlighted: boolean;
    onHighlight: () => void;
    onPick: (event: MouseEvent) => void;
}) {
    return (
        <div
            id={id}
            role="option"
            aria-selected={highlighted}
            data-index={index}
            onMouseMove={highlighted ? undefined : onHighlight}
            // Keeps the field focused.
            onMouseDown={(event) => event.preventDefault()}
            onClick={onPick}
            className={cn(
                "flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-text select-none",
                highlighted && "bg-hover"
            )}
        >
            <span className="flex w-4 shrink-0 justify-center">{item.icon}</span>
            <span className="max-w-full min-w-0 shrink truncate">{item.label}</span>
            {item.detail && <span className="min-w-0 flex-1 shrink-[3] truncate text-muted">{item.detail}</span>}
            <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-3 text-[11px] text-muted tabular-nums">
                {item.trailing}
                {item.action && <Keys action={item.action} />}
            </span>
        </div>
    );
}

function Keys({ action }: { action: ActionId }) {
    return <ShortcutKeys shortcut={useBinding(action)} variant="plain" />;
}
