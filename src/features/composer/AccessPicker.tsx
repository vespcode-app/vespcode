import { useRef, useState } from "react";
import { CheckIcon, ClipboardTextIcon } from "@phosphor-icons/react";
import type { ChatConfig } from "@/proto";
import { cn } from "@/lib/cn";
import { Menu, Switch } from "@/ui";
import { pickerTriggerClassName } from "@/ui/chip";
import { ACCESS_MODES } from "./access";

/** A row with its name over what it means. */
const rowClassName = cn(
    "flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 outline-none select-none",
    "data-highlighted:bg-hover"
);

/** The trigger's words, which a narrow composer drops for just the icon. */
const wordsClassName = "@max-sm/composer:hidden";

/**
 * What the agent may do without asking, and plan mode, in one picker on the
 * composer: the access modes with what each means (the picked one checked),
 * then a plan mode switch. A change reaches a running agent at once;
 * Shift+Tab in the field toggles plan mode too. The trigger is the mode's
 * icon and name, a quiet label rather than a dropdown; in a narrow composer
 * only the icon.
 */
export function AccessPicker({ config, onChange }: { config: ChatConfig; onChange: (config: ChatConfig) => void }) {
    const mode = ACCESS_MODES.find((m) => m.id === config.access) ?? ACCESS_MODES[2]!;
    const triggerRef = useRef<HTMLButtonElement>(null);
    // The trigger's horizontal span when the menu opened: toggling plan mode
    // widens it, and the open menu shouldn't slide with it.
    const span = useRef<{ left: number; width: number } | null>(null);
    const [anchor] = useState(() => ({
        getBoundingClientRect: () => {
            const rect = triggerRef.current?.getBoundingClientRect() ?? new DOMRect();
            const s = span.current;
            return s ? new DOMRect(s.left, rect.top, s.width, rect.height) : rect;
        },
    }));
    const Icon = mode.icon;
    return (
        <Menu
            onOpenChange={(open) => {
                const rect = triggerRef.current?.getBoundingClientRect();
                if (open && rect) span.current = { left: rect.left, width: rect.width };
            }}
        >
            <Menu.Trigger
                ref={triggerRef}
                aria-label={`Access: ${mode.label}${config.plan ? ", plan mode" : ""}`}
                className={cn(pickerTriggerClassName, "shrink-0")}
            >
                {config.plan ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-text">
                        <ClipboardTextIcon className="size-3.5" weight="fill" />
                        <span className={wordsClassName}>Plan</span>
                        <span className={cn("text-muted", wordsClassName)}>·</span>
                    </span>
                ) : (
                    <Icon className="size-3.5 shrink-0" />
                )}
                <span className={cn("truncate", wordsClassName)}>{mode.label}</span>
            </Menu.Trigger>
            <Menu.Content side="top" align="center" sideOffset={6} anchor={anchor} className="w-64">
                {ACCESS_MODES.map((m) => (
                    <Menu.Item
                        key={m.id}
                        onClick={() => onChange({ ...config, access: m.id })}
                        className={rowClassName}
                    >
                        <m.icon className="size-3.5 shrink-0 text-muted" />
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="text-[13px] text-text">{m.label}</span>
                            <span className="text-[11px] text-muted">{m.description}</span>
                        </span>
                        {m.id === mode.id && <CheckIcon className="size-3.5 shrink-0 text-text" />}
                    </Menu.Item>
                ))}
                <Menu.Separator />
                <Menu.Item
                    closeOnClick={false}
                    onClick={() => onChange({ ...config, plan: !config.plan })}
                    className={rowClassName}
                >
                    <ClipboardTextIcon className="size-3.5 shrink-0 text-muted" />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[13px] text-text">Plan mode</span>
                        <span className="text-[11px] text-muted">Plans before changing anything</span>
                    </span>
                    <Switch
                        size="sm"
                        checked={config.plan}
                        tabIndex={-1}
                        aria-hidden
                        className="pointer-events-none shrink-0"
                    />
                </Menu.Item>
            </Menu.Content>
        </Menu>
    );
}
