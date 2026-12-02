import { currentFolder, useCurrentFolder } from "@/features/changes/open";
import { files, useFilesStore } from "./store";

/** The folder the file panel shows: the pinned one, else the open chat's; "" when there's neither. */
export function useFilesRoot(): string {
    const pinned = useFilesStore((s) => s.pinned);
    const current = useCurrentFolder();
    return pinned ?? current ?? "";
}

/**
 * Has the file panel show `folder`: following the open chat again when it's
 * that chat's, else pinned to it.
 */
export function showFolder(folder: string) {
    const current = currentFolder();
    const pinned = useFilesStore.getState().pinned;
    if ((pinned ?? current) !== folder) files.pin(folder === current ? null : folder);
}
