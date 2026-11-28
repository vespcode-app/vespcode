import type { ComponentProps, ReactNode } from "react";
import type { ShortcutRef } from "@/keybindings/runtime";
import { cn } from "@/lib/cn";
import { iconButtonClassName } from "./classNames";
import { Tooltip, type TooltipContentProps } from "./Tooltip";

export type IconButtonProps = Omit<ComponentProps<"button">, "aria-label"> & {
    /** The button's accessible name, and its tooltip unless `tooltip` says otherwise. */
    label: string;
    tooltip?: ReactNode;
    /** Where the tooltip opens; below by default. */
    side?: TooltipContentProps["side"];
    /** An action id (or fixed combo) shown in the tooltip. */
    shortcut?: ShortcutRef;
};

/** The square icon-only button (`iconButtonClassName`) with its label as a tooltip. */
export function IconButton({
    label,
    tooltip = label,
    side = "bottom",
    shortcut,
    className,
    ...props
}: IconButtonProps) {
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        aria-label={label}
                        className={cn(iconButtonClassName, className)}
                        {...props}
                    />
                }
            />
            <Tooltip.Content side={side} shortcut={shortcut}>
                {tooltip}
            </Tooltip.Content>
        </Tooltip>
    );
}
