import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui";

/** A button in a reply's footer (copy, fork, the turn's changes), its tooltip below it. */
export function ReplyAction({ tooltip, className, ...props }: ComponentProps<"button"> & { tooltip: ReactNode }) {
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        className={cn(
                            "inline-flex h-6 items-center justify-center rounded-sm text-muted/85 transition-colors",
                            "hover:bg-hover hover:text-text disabled:pointer-events-none disabled:opacity-50",
                            className
                        )}
                        {...props}
                    />
                }
            />
            <Tooltip.Content side="bottom">{tooltip}</Tooltip.Content>
        </Tooltip>
    );
}
