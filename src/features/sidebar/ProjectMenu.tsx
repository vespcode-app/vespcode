import { CopyIcon, FolderOpenIcon, PencilSimpleIcon, TrashIcon } from "@phosphor-icons/react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { projects, useProjectName } from "@/features/projects";
import { copyText } from "@/lib/clipboard";
import { baseName } from "@/lib/paths";
import { isTauri, REVEAL_LABEL } from "@/lib/platform";
import { Menu, useInlineRename } from "@/ui";

/**
 * A project's menu in the sidebar: Rename (in place; the folder keeps its
 * name), show its folder, copy its path, Remove (off the lists; its chats
 * come back with it when it's added again).
 */
export function ProjectMenuItems({ path, onRename }: { path: string; onRename: () => void }) {
    return (
        <>
            <Menu.Item onClick={onRename}>
                <PencilSimpleIcon />
                Rename
            </Menu.Item>
            <Menu.Item disabled={!isTauri} onClick={() => void revealItemInDir(path).catch(() => {})}>
                <FolderOpenIcon />
                {REVEAL_LABEL}
            </Menu.Item>
            <Menu.Item onClick={() => void copyText(path)}>
                <CopyIcon />
                Copy path
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item variant="destructive" onClick={() => projects.remove(path)}>
                <TrashIcon />
                Remove
            </Menu.Item>
        </>
    );
}

/** The project's name in place, editable: Enter or leaving saves, Escape cancels, blank goes back to the folder's name. */
export function ProjectRenameField({ path, onDone }: { path: string; onDone: () => void }) {
    const name = useProjectName(path);
    const { finish, value, inputProps } = useInlineRename({
        onEnter: () => end(true),
        onEscape: () => end(false),
        onBlur: () => end(true)
    });
    const end = (save: boolean) =>
        finish(() => {
            if (save) projects.rename(path, value());
            onDone();
        });
    return (
        <input
            {...inputProps}
            defaultValue={name}
            placeholder={baseName(path)}
            aria-label="Project name"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-xs font-medium text-text outline-none placeholder:text-muted/75"
        />
    );
}
