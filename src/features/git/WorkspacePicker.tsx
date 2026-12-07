import { useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { FolderIcon, GitBranchIcon, GitForkIcon } from "@phosphor-icons/react";
import type { Workspace } from "@/features/composer/store";
import { ProjectIcon, useProjectNames } from "@/features/projects";
import { cn } from "@/lib/cn";
import type { Chat } from "@/proto";
import { Tooltip } from "@/ui";
import { chipClassName, chipTriggerClassName, popupClassName } from "@/ui/chip";
import { DeleteBranchDialog, NewBranchDialog } from "./BranchDialogs";
import { BranchList, type BranchDialog } from "./BranchList";
import { ProjectCard } from "./ProjectCard";
import { git, useGitRepo } from "./store";
import { WorktreeFooter, WorktreeSwitch } from "./WorktreeRows";

/** The chip whose card is open. */
type Card = "project" | "branch";

/**
 * Where a chat works, in two chips under the composer: the project, then
 * its branch ("from main" when the next chat is to get a worktree of its
 * own).
 *
 * In the new-chat view the project chip lists the projects under a search
 * (a pasted path can be used as one; the folder button opens the system
 * dialog). In a checkout, the branch chip lists the branches, and under
 * them a "New worktree" switch: on, the chat gets a new branch in a folder
 * of its own on the first prompt, and picking a branch says what it starts
 * from, which leaves the checkout alone. Off, picking one switches to it.
 *
 * Once the chat exists its project is fixed (`chat`, or `frozen` while its
 * worktree is being made): only the branch chip opens, and for a worktree
 * chat its card ends with what it branched from and its folder.
 */
export function WorkspacePicker({
    chat,
    folder,
    cwd,
    frozen = false,
    onFolderChange,
    workspace,
    onWorkspaceChange,
    base,
    onBaseChange
}: {
    chat: Chat | null;
    /** The project: the chat's folder, or the one picked for the next chat. */
    folder: string | null;
    /** Where the agent works: a chat's worktree, else `folder`. */
    cwd: string | null;
    frozen?: boolean;
    onFolderChange: (path: string | null) => void;
    workspace: Workspace;
    onWorkspaceChange: (workspace: Workspace) => void;
    /** What a new chat's worktree starts from; null for the checked-out branch. */
    base: string | null;
    onBaseChange: (base: string | null) => void;
}) {
    const repo = useGitRepo(cwd);
    const nameOf = useProjectNames();
    const [open, setOpen] = useState<Card | null>(null);
    const [menuFor, setMenuFor] = useState<string | null>(null);
    const [dialog, setDialog] = useState<BranchDialog | null>(null);

    const picking = !chat && !frozen;
    // A worktree starts from a commit.
    const canWorktree = !!repo?.commit;
    const mode: Workspace = !chat && workspace === "worktree" && canWorktree ? "worktree" : "local";
    const head = repo ? (repo.branch ?? repo.commit ?? "No commits") : "";
    /** The base shown: the picked one while it's still there, else what's checked out. */
    const from =
        (base && repo?.branches.some((b) => b.name === base) ? base : null) ?? repo?.branch ?? repo?.commit ?? "HEAD";
    const forked = mode === "worktree" || !!chat?.worktree;

    const projectLabel = (
        <>
            {folder ? <ProjectIcon path={folder} className="size-3.5" /> : <FolderIcon className="size-3.5 shrink-0" />}
            <span className="truncate">{folder ? nameOf(folder) : "Choose a folder"}</span>
        </>
    );
    const branchLabel = (
        <>
            {forked ? <GitForkIcon className="size-3.5 shrink-0" /> : <GitBranchIcon className="size-3.5 shrink-0" />}
            <span className="truncate">{mode === "worktree" ? `from ${from}` : head}</span>
        </>
    );
    // Yields first under pressure, so the project's name truncates last.
    const branchChipClassName = "shrink-[1000]";
    // Tighter than the shared chip, so the icons line up under the composer's edge.
    const chip = cn(chipClassName, "px-1.5");

    /** The project where it can't be changed, its full path on hover. */
    const fixedProject = folder && (
        <Tooltip>
            <Tooltip.Trigger render={<span className={cn(chip, "cursor-default")} />}>
                {projectLabel}
            </Tooltip.Trigger>
            <Tooltip.Content side="top">{folder}</Tooltip.Content>
        </Tooltip>
    );

    // Nothing to pick: a fixed project outside a checkout, or a worktree on its way.
    if (frozen || (chat && !repo)) {
        return (
            <>
                {fixedProject}
                {folder && repo && (
                    <span className={cn(chip, branchChipClassName, "cursor-default")}>{branchLabel}</span>
                )}
            </>
        );
    }

    const close = () => setOpen(null);
    const onOpenChange = (card: Card) => (next: boolean) => {
        // The other chip's press may already have opened its card.
        setOpen((current) => (next ? card : current === card ? null : current));
        if (next && cwd) void git.refresh(cwd);
    };
    const openDialog = (next: BranchDialog) => {
        setMenuFor(null);
        close();
        setDialog(next);
    };
    const baseChoice = mode === "worktree" ? { value: from, onChange: onBaseChange } : undefined;

    return (
        <>
            {picking ? (
                <ChipCard
                    open={open === "project"}
                    onOpenChange={onOpenChange("project")}
                    held={!!menuFor}
                    label="Choose a project"
                    tooltip={folder}
                    chip={projectLabel}
                    chipClassName={cn(!folder && "text-warning")}
                >
                    <ProjectCard
                        folder={folder}
                        onFolderChange={onFolderChange}
                        onClose={close}
                    />
                </ChipCard>
            ) : (
                fixedProject
            )}

            {folder && cwd && repo && (
                <ChipCard
                    open={open === "branch"}
                    onOpenChange={onOpenChange("branch")}
                    held={!!menuFor}
                    label={mode === "worktree" ? "Choose what the worktree starts from" : "Switch branch"}
                    chip={branchLabel}
                    chipClassName={branchChipClassName}
                >
                    <BranchList
                        cwd={cwd}
                        repo={repo}
                        base={baseChoice}
                        menuFor={menuFor}
                        onMenuChange={setMenuFor}
                        onDialog={openDialog}
                        onDone={close}
                    />
                    {picking && (
                        <WorktreeSwitch
                            checked={mode === "worktree"}
                            disabled={!canWorktree}
                            onChange={(on) => onWorkspaceChange(on ? "worktree" : "local")}
                        />
                    )}
                    {chat?.worktree && <WorktreeFooter worktree={chat.worktree} />}
                </ChipCard>
            )}

            {cwd && (
                <>
                    <NewBranchDialog
                        cwd={cwd}
                        from={dialog?.kind === "new" ? dialog.from : null}
                        onClose={() => setDialog(null)}
                    />
                    <DeleteBranchDialog
                        cwd={cwd}
                        branch={dialog?.kind === "delete" ? dialog.branch : null}
                        into={head}
                        onClose={() => setDialog(null)}
                    />
                </>
            )}
        </>
    );
}

/** A chip under the composer and the card it opens above itself. */
function ChipCard({
    open,
    onOpenChange,
    held,
    label,
    tooltip,
    chip,
    chipClassName,
    children
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** A row's menu is open: it lives outside the popup, and the card stays open under it. */
    held: boolean;
    /** The card's accessible name. */
    label: string;
    /** Shown over the chip on hover; quiet while the card is open. */
    tooltip?: string | null;
    chip: ReactNode;
    chipClassName?: string;
    children: ReactNode;
}) {
    return (
        <Popover.Root
            open={open}
            onOpenChange={(next, details) => {
                if (!next && held) {
                    details.cancel();
                    return;
                }
                onOpenChange(next);
            }}
        >
            <Tooltip disabled={!tooltip || open}>
                <Tooltip.Trigger render={<Popover.Trigger className={cn(chipTriggerClassName, "px-1.5", chipClassName)} />}>
                    {chip}
                </Tooltip.Trigger>
                <Tooltip.Content side="top">{tooltip}</Tooltip.Content>
            </Tooltip>
            <Popover.Portal>
                <Popover.Positioner
                    side="top"
                    align="start"
                    sideOffset={6}
                    // The extra room on top keeps it off the top bar, the window's drag handle.
                    collisionPadding={{ top: 48, right: 12, bottom: 12, left: 12 }}
                    className="outline-none"
                >
                    <Popover.Popup aria-label={label} className={cn(popupClassName, "w-72 min-w-0 rounded-lg p-1")}>
                        {children}
                    </Popover.Popup>
                </Popover.Positioner>
            </Popover.Portal>
        </Popover.Root>
    );
}
