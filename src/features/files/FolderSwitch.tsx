import { useState } from "react";
import { CaretDownIcon, LinkSimpleBreakIcon } from "@phosphor-icons/react";
import { ProjectCard } from "@/features/git";
import { useProjectNames } from "@/features/projects";
import { cn } from "@/lib/cn";
import { IconButton, Popover, Tooltip } from "@/ui";
import { files, useFilesStore } from "./store";

/**
 * The file panel's folder, as a button that lists the projects to show
 * instead. A folder picked there stays shown whatever chat is open, until the
 * button beside it goes back to following the open chat.
 */
export function FolderSwitch({ root }: { root: string }) {
    const pinned = useFilesStore((s) => s.pinned) !== null;
    const nameOf = useProjectNames();
    const [open, setOpen] = useState(false);

    return (
        <>
            <Popover open={open} onOpenChange={setOpen}>
                <Tooltip disabled={!root || open}>
                    <Tooltip.Trigger
                        render={
                            <Popover.Trigger
                                aria-label="Choose the folder shown"
                                className={cn(
                                    "flex h-6 min-w-0 items-center gap-1 rounded-md px-1.5 outline-none select-none",
                                    "text-xs font-medium text-text/85 transition-colors duration-100",
                                    "hover:bg-hover hover:text-text focus-visible:bg-hover data-[popup-open]:bg-hover"
                                )}
                            />
                        }
                    >
                        <span className="min-w-0 truncate">{root ? nameOf(root) : "Files"}</span>
                        <CaretDownIcon className="size-2.5 shrink-0 text-muted" weight="bold" />
                    </Tooltip.Trigger>
                    <Tooltip.Content side="bottom">{root}</Tooltip.Content>
                </Tooltip>
                <Popover.Content align="start" aria-label="Choose the folder shown" className="gap-0 overflow-hidden p-1">
                    <ProjectCard
                        folder={root || null}
                        onFolderChange={files.pin}
                        onClose={() => setOpen(false)}
                        remember={false}
                    />
                </Popover.Content>
            </Popover>
            {pinned && (
                <IconButton label="Follow the open chat" onClick={() => files.pin(null)}>
                    <LinkSimpleBreakIcon className="size-3.5" />
                </IconButton>
            )}
            <span className="flex-1" />
        </>
    );
}
