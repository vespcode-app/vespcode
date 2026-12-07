import type { ComponentProps, ReactNode } from "react";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useCopy } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { Tooltip } from "@/ui";

/** A button under a reply or a prompt (copy, fork, the turn's changes), its tooltip below it. */
export function ReplyAction({ tooltip, className, ...props }: ComponentProps<"button"> & { tooltip: ReactNode }) {
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <button
                        type="button"
                        className={cn(
                            "inline-flex h-6 shrink-0 items-center justify-center rounded-md text-muted outline-none transition-colors duration-150",
                            "hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text",
                            "disabled:pointer-events-none disabled:opacity-50",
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

/** Copies `text`, a check standing in for the icon a moment after. */
export function CopyButton({ text, className }: { text: string; className?: string }) {
    const [copied, copy] = useCopy();
    return (
        <ReplyAction
            tooltip={copied ? "Copied" : "Copy"}
            aria-label="Copy"
            onClick={() => copy(text)}
            className={cn("size-6", className)}
        >
            {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </ReplyAction>
    );
}
