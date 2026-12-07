import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CaretRightIcon, MagnifyingGlassIcon, StarIcon } from "@phosphor-icons/react";
import type { Catalog, HarnessId, Model, ReasoningLevel } from "@/proto";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui";
import { footerButtonClassName, searchInputClassName } from "@/ui/chip";
import { HARNESS_LABELS, REASONING_LABELS } from "./catalog";
import { HarnessMark } from "./HarnessMark";
import { useFavoriteModels } from "./favorites";

/** A row is 28px plus the list's 2px gap; tabs and scrolling count in rows. */
export const ROW_PITCH = 30;
/** Rows shown before the list scrolls. */
const VISIBLE_ROWS = 7;

type Row = { model: Model; harness: HarnessId; favorite: boolean };
/** A run of rows the tab strip can jump to: the starred ones, then each harness's. */
type Group = { id: "starred" | HarnessId; label: string; start: number };

const isRow = (row: Row, harness: HarnessId, model: Model) => row.harness === harness && row.model.id === model.id;

function matches(row: Row, query: string) {
    return `${row.model.label} ${row.model.id}`.toLowerCase().includes(query);
}

/** The search field, which takes focus as the card opens. */
export const SEARCH_ID = "model-picker-search";

/** The footer row whose card is open beside the picker. */
export type Side = "fast" | "effort";

/** The card: tabs to jump between harnesses, a search, the models, and the picked one's fast mode and effort. */
export function ModelCard({
    listed,
    harness,
    model,
    reasoning,
    fast,
    showFast,
    showEffort,
    onPick,
    side,
    onToggleSide
}: {
    listed: { harness: HarnessId; catalog: Catalog }[];
    harness: HarnessId;
    model: Model;
    reasoning: ReasoningLevel | undefined;
    fast: boolean;
    showFast: boolean;
    showEffort: boolean;
    onPick: (row: Row) => void;
    side: Side | null;
    onToggleSide: (side: Side) => void;
}) {
    const [favorites, toggleFavorite] = useFavoriteModels();
    const [query, setQuery] = useState("");
    const listRef = useRef<HTMLDivElement>(null);

    // Starred models first, then each harness's rest, in catalog order.
    const { rows, groups } = useMemo(() => {
        const starred: Row[] = [];
        const rest: Row[][] = listed.map(() => []);
        listed.forEach(({ harness, catalog }, i) => {
            for (const m of catalog.models) {
                const row = { model: m, harness, favorite: favorites.includes(m.id) };
                (row.favorite ? starred : rest[i]).push(row);
            }
        });
        const groups: Group[] = [];
        if (starred.length) groups.push({ id: "starred", label: "Starred", start: 0 });
        let start = starred.length;
        listed.forEach(({ harness }, i) => {
            if (rest[i].length) groups.push({ id: harness, label: HARNESS_LABELS[harness], start });
            start += rest[i].length;
        });
        return { rows: [...starred, ...rest.flat()], groups };
    }, [listed, favorites]);

    const q = query.trim().toLowerCase();
    const shown = q ? rows.filter((row) => matches(row, q)) : rows;
    const selectedIndex = shown.findIndex((row) => isRow(row, harness, model));
    const [active, setActive] = useState(Math.max(0, selectedIndex));
    /** Keyboard moves scroll the active row into view; the pointer doesn't. */
    const keyboardRef = useRef(false);

    // Opens on the current model: at the top of the list when it's near
    // there, else centred.
    useLayoutEffect(() => {
        const list = listRef.current;
        if (!list || selectedIndex < VISIBLE_ROWS - 2) return;
        list.scrollTop = (selectedIndex - Math.floor(VISIBLE_ROWS / 2)) * ROW_PITCH;
        // Once, on open.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useLayoutEffect(() => {
        if (!keyboardRef.current) return;
        listRef.current
            ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
            ?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const pick = (row: Row) => {
        if (!isRow(row, harness, model)) onPick(row);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        const last = shown.length - 1;
        const move = (next: number) => {
            event.preventDefault();
            keyboardRef.current = true;
            setActive(Math.max(0, Math.min(last, next)));
        };
        switch (event.key) {
            case "ArrowDown":
                return move(active + 1);
            case "ArrowUp":
                return move(active - 1);
            case "PageDown":
                return move(active + VISIBLE_ROWS);
            case "PageUp":
                return move(active - VISIBLE_ROWS);
            case "Enter": {
                event.preventDefault();
                const row = shown[active];
                if (row) pick(row);
                return;
            }
        }
    };

    // The lit tab is the highlighted row's group: a tab click highlights its
    // first row, and hovering or arrowing through rows moves it along.
    const viewed = [...groups].reverse().find((g) => g.start <= active)?.id;

    return (
        <div className="flex flex-col">
            {/* Searching flattens the list, so the tabs step aside; one group
                has nothing to jump between. */}
            {!q && groups.length > 1 && (
                <div className="hide-scrollbar flex h-8 shrink-0 items-center gap-0.5 overflow-x-auto pb-1">
                    {groups.map((group) => (
                        <Tooltip key={group.id}>
                            <Tooltip.Trigger
                                render={
                                    <button
                                        type="button"
                                        aria-label={`Jump to ${group.label}`}
                                        onClick={() => {
                                            listRef.current?.scrollTo({ top: group.start * ROW_PITCH });
                                            keyboardRef.current = false;
                                            setActive(group.start);
                                        }}
                                        className={cn(
                                            "inline-flex size-7 shrink-0 items-center justify-center rounded-md outline-none",
                                            "transition-[background-color,opacity] duration-150",
                                            viewed === group.id
                                                ? "bg-hover text-text"
                                                : "text-muted opacity-60 hover:bg-hover/60 hover:opacity-100"
                                        )}
                                    >
                                        {group.id === "starred" ? (
                                            <StarIcon weight="fill" className="size-3.5" />
                                        ) : (
                                            <HarnessMark harness={group.id} className="size-3.5" />
                                        )}
                                    </button>
                                }
                            />
                            <Tooltip.Content side="top">{group.label}</Tooltip.Content>
                        </Tooltip>
                    ))}
                </div>
            )}

            {/* As in the folder picker; the divider runs across the card's inset. */}
            <label className="-mx-1 mb-1 flex shrink-0 items-center gap-2 border-b border-border/80 px-3">
                <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted" />
                <input
                    id={SEARCH_ID}
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        keyboardRef.current = false;
                        setActive(0);
                        listRef.current?.scrollTo({ top: 0 });
                    }}
                    onKeyDown={onKeyDown}
                    placeholder="Search models…"
                    aria-label="Search models"
                    aria-activedescendant={shown[active] ? `model-row-${active}` : undefined}
                    className={cn(searchInputClassName, "text-[13px] placeholder:text-muted")}
                />
            </label>

            <div
                ref={listRef}
                role="listbox"
                aria-label="Models"
                style={{ maxHeight: VISIBLE_ROWS * ROW_PITCH }}
                className="hide-scrollbar flex flex-col gap-0.5 overflow-y-auto overscroll-contain"
            >
                {shown.length === 0 && (
                    <p className="px-2 py-3 text-center text-[13px] text-muted">No models match.</p>
                )}
                {shown.map((row, index) => (
                    <ModelRow
                        key={`${row.harness}:${row.model.id}`}
                        index={index}
                        row={row}
                        selected={isRow(row, harness, model)}
                        active={index === active}
                        onHover={() => {
                            keyboardRef.current = false;
                            setActive(index);
                        }}
                        onPick={() => pick(row)}
                        onStar={() => toggleFavorite(row.model.id)}
                    />
                ))}
            </div>

            {/* Fast mode and effort belong to the picked model, not the
                highlighted one: each model has its own. */}
            {(showFast || showEffort) && (
                <div className="-mx-1 mt-1 flex flex-col gap-0.5 border-t border-border/80 px-1 pt-1">
                    {showFast && (
                        <FooterRow
                            label="Fast mode"
                            value={fast ? "On" : "Off"}
                            expanded={side === "fast"}
                            onClick={() => onToggleSide("fast")}
                        />
                    )}
                    {showEffort && (
                        <FooterRow
                            label="Reasoning"
                            value={reasoning && REASONING_LABELS[reasoning]}
                            expanded={side === "effort"}
                            onClick={() => onToggleSide("effort")}
                        />
                    )}
                </div>
            )}
        </div>
    );
}

/** A footer row: its setting and value, opening its choices beside the card. */
function FooterRow({
    label,
    value,
    expanded,
    onClick
}: {
    label: string;
    value: string | undefined;
    expanded: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-expanded={expanded}
            onClick={onClick}
            className={cn(
                footerButtonClassName,
                "h-7 rounded-md px-2 py-0 text-[13px] text-text hover:bg-hover aria-expanded:bg-hover"
            )}
        >
            <span>{label}</span>
            <span className="ml-auto text-muted">{value}</span>
            <CaretRightIcon className="size-3 text-muted" />
        </button>
    );
}

function ModelRow({
    index,
    row,
    selected,
    active,
    onHover,
    onPick,
    onStar
}: {
    index: number;
    row: Row;
    selected: boolean;
    active: boolean;
    onHover: () => void;
    onPick: () => void;
    onStar: () => void;
}) {
    const description = row.model.description;
    return (
        <div
            id={`model-row-${index}`}
            data-index={index}
            role="option"
            aria-selected={selected}
            onMouseMove={active ? undefined : onHover}
            onClick={onPick}
            className={cn(
                "group/row flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-md pr-0.5 pl-2 select-none",
                "text-[13px] text-text transition-colors duration-100",
                // The picked model is filled; the one under the pointer or the arrow keys, lighter.
                selected ? "bg-hover" : active && "bg-raised"
            )}
        >
            <HarnessMark harness={row.harness} className="size-3.5 shrink-0" />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                <span className="max-w-full shrink-0 truncate">{row.model.label}</span>
                {/* The row under the pointer or the arrow keys says what it is. */}
                {active && description && (
                    <span className="min-w-0 truncate text-[11px] text-muted">{description}</span>
                )}
            </span>
            <button
                type="button"
                aria-label={`${row.favorite ? "Unstar" : "Star"} ${row.model.label}`}
                aria-pressed={row.favorite}
                onClick={(event) => {
                    event.stopPropagation();
                    onStar();
                }}
                className={cn(
                    "inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none",
                    "transition-[color,opacity] duration-150",
                    row.favorite ? "text-text" : "text-muted hover:text-text",
                    // Quiet until the row is hovered or the model is starred.
                    !row.favorite && !active && "opacity-0"
                )}
            >
                <StarIcon weight={row.favorite ? "fill" : "regular"} className="size-3.5" />
            </button>
        </div>
    );
}
