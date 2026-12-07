import { useState } from "react";
import { CaretDownIcon, LightningIcon } from "@phosphor-icons/react";
import type { ChatConfig, HandoffMode, HarnessId, Model } from "@/proto";
import { cn } from "@/lib/cn";
import { holdLoading } from "@/lib/devLoading";
import { Skeleton } from "@/ui/Skeleton";
import { Popover } from "@base-ui/react/popover";
import { pickerTriggerClassName, popupClassName } from "@/ui/chip";
import {
    fitConfig,
    harnessOf,
    HARNESSES,
    hasFastMode,
    isFastMode,
    REASONING_LABELS,
    refreshCatalog,
    resolveModel,
    resolveReasoning,
    useCatalogs,
    withFastMode
} from "./catalog";
import { HarnessMark } from "./HarnessMark";
import { ModelCard, SEARCH_ID, type Side } from "./ModelCard";
import { HandoffCard, SideCard } from "./SideCards";

const FAST_CHOICES = [
    { id: "on", label: "On" },
    { id: "off", label: "Off" }
] as const;

/**
 * Model and reasoning effort in one picker. The chip names the model with
 * its harness's mark and the effort after it (models without levels have
 * none).
 *
 * The card lists every installed harness's models under tabs (starred
 * models first, then Claude's, Codex's and Antigravity's); picking another harness's
 * model moves the chat there, in a new session. A search sits
 * above and a Reasoning row below, which opens the picked model's levels in
 * a card beside it; models with fast mode (Opus) get a Fast mode row above
 * it that opens On / Off the same way; while it's on, a bolt replaces the
 * chip's mark. A model's effort defaults to High (else Medium, else its
 * first level). Picking a model keeps the card open so its effort can be
 * set next.
 *
 * Given `handoff` (a chat with a conversation to carry on), picking another
 * model asks where to continue first: in this chat or a new one, either way
 * in a new session with a summary of it, since another model would get the
 * whole history again uncached. Another model of the same harness can also
 * keep the session.
 *
 * Elsewhere (Settings › Chats), `placement` and `triggerClassName` fit it
 * to a form; `modelOnly` drops effort and fast mode, for runs that take
 * neither (text generation); `harnesses` limits what it lists.
 */
export function ModelPicker({
    config,
    onChange,
    placement = "top",
    triggerClassName,
    modelOnly = false,
    harnesses = HARNESSES,
    handoff
}: {
    config: ChatConfig;
    onChange: (config: ChatConfig) => void;
    placement?: "top" | "bottom";
    triggerClassName?: string;
    modelOnly?: boolean;
    harnesses?: HarnessId[];
    handoff?: PickerHandoff;
}) {
    const catalogs = useCatalogs();
    const harness = harnessOf(config);
    const catalog = catalogs[harness] ?? null;
    const model = resolveModel(catalog, config);
    // Installed ones, and the config's own even when it isn't.
    const listed = harnesses.flatMap((id) => {
        const c = catalogs[id];
        return c && (c.installed || id === harness) ? [{ harness: id, catalog: c }] : [];
    });
    const reasoning = modelOnly ? undefined : resolveReasoning(model, config);
    const fast = !modelOnly && isFastMode(model, config);
    const showFast = !modelOnly && hasFastMode(model);
    const showEffort = !modelOnly && !!model?.reasoningLevels.length;
    const [open, setOpen] = useState(false);
    const [side, setSide] = useState<Side | null>(null);
    // Another model, waiting on where to continue.
    const [pending, setPending] = useState<{ config: ChatConfig; model: Model } | null>(null);
    const toggleSide = (next: Side) => {
        setPending(null);
        setSide((s) => (s === next ? null : next));
    };

    if (holdLoading("models") || !catalog) {
        // The chip to come: a mark and a model's name.
        return (
            <span role="status" aria-label="Loading models" className="flex h-7 items-center gap-1.5 px-2">
                <Skeleton className="size-3.5 rounded-sm" />
                <Skeleton className="h-3 w-24 rounded-sm" />
            </span>
        );
    }
    if (!model) {
        return <span className="h-7 truncate px-2 text-xs leading-7 text-muted select-none">No models</span>;
    }

    return (
        <Popover.Root
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next) void refreshCatalog();
                else {
                    setSide(null);
                    setPending(null);
                }
            }}
        >
            <Popover.Trigger
                aria-label={`Model: ${model.label}`}
                className={cn(
                    pickerTriggerClassName,
                    "h-7 gap-1.5 rounded-md px-2 text-xs",
                    triggerClassName
                )}
            >
                {fast ? (
                    <LightningIcon weight="fill" aria-label="Fast mode" className="size-3.5 shrink-0 text-text" />
                ) : (
                    <HarnessMark harness={harness} className="size-3.5 shrink-0" />
                )}
                <span className="truncate font-medium text-text">{model.label}</span>
                {reasoning && (
                    // Yields first under pressure, so the model name truncates last.
                    <span className="min-w-0 shrink-[1000] truncate">{REASONING_LABELS[reasoning]}</span>
                )}
                <CaretDownIcon className="size-3 shrink-0" />
            </Popover.Trigger>
            <Popover.Portal>
                <Popover.Positioner
                    side={placement}
                    align="end"
                    sideOffset={8}
                    // The extra room on top keeps it off the top bar, the
                    // window's drag handle.
                    collisionPadding={{ top: 48, right: 12, bottom: 12, left: 12 }}
                >
                    <Popover.Popup
                        aria-label="Choose a model"
                        initialFocus={() => document.getElementById(SEARCH_ID)}
                        className={cn(popupClassName, "w-72 min-w-0 rounded-lg p-1")}
                    >
                        <ModelCard
                            listed={listed}
                            harness={harness}
                            model={model}
                            reasoning={reasoning}
                            fast={fast}
                            showFast={showFast}
                            showEffort={showEffort}
                            onPick={(row) => {
                                const next = fitConfig(catalogs[row.harness] ?? catalog, {
                                    ...config,
                                    harness: row.harness,
                                    model: row.model.id
                                });
                                if (handoff) {
                                    setSide(null);
                                    setPending({ config: next, model: row.model });
                                    return;
                                }
                                setPending(null);
                                onChange(next);
                            }}
                            side={side}
                            onToggleSide={toggleSide}
                        />
                    </Popover.Popup>
                    {pending && handoff && (
                        <HandoffCard
                            harness={harnessOf(pending.config)}
                            model={pending.model}
                            canKeep={harnessOf(pending.config) === harness}
                            blocked={handoff.blocked}
                            onSelect={(mode) => {
                                if (mode === "keep") onChange(pending.config);
                                else handoff.onHandoff(pending.config, mode);
                                setPending(null);
                                setOpen(false);
                            }}
                        />
                    )}
                    {/* Siblings of the popup, which clips its overflow; the
                        positioner is what they're placed against. */}
                    {side === "fast" && showFast && (
                        <SideCard
                            label="Fast mode"
                            options={FAST_CHOICES}
                            value={fast ? "on" : "off"}
                            // Level with the Fast mode row, one above Reasoning.
                            lift={showEffort}
                            onSelect={(choice) => {
                                onChange(withFastMode(config, choice === "on"));
                                setSide(null);
                            }}
                        />
                    )}
                    {side === "effort" && showEffort && (
                        <SideCard
                            label="Reasoning effort"
                            // Highest first, so the list reads the way the effort grows.
                            options={[...model.reasoningLevels]
                                .reverse()
                                .map((level) => ({ id: level, label: REASONING_LABELS[level] }))}
                            value={reasoning}
                            onSelect={(reasoning) => {
                                onChange({ ...config, reasoning });
                                setSide(null);
                            }}
                        />
                    )}
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}

/** A chat the picker can hand to another model's agent. */
export type PickerHandoff = {
    /** Why it can't be now (a turn running), else null. */
    blocked: string | null;
    onHandoff: (config: ChatConfig, mode: HandoffMode) => void;
};
