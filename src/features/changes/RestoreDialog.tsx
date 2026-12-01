import { useEffect, useMemo, useState } from "react";
import { WarningIcon } from "@phosphor-icons/react";
import { gitApi } from "@/features/git/api";
import { errorMessage } from "@/lib/errors";
import type { RestorePreview } from "@/proto";
import { ConfirmDialog, Skeleton, useLastNonNull } from "@/ui";
import { FileList } from "./FileList";
import { parsePatch } from "./patchFiles";
import { restoreCheckpoint } from "./turn";

/** What to restore: the checkout in `cwd`, to how the chat's prompt `promptId` found it. */
export type RestoreRequest = { chatId: string; cwd: string; promptId: string };

/** What was read for a request: what restoring would do, or why that can't be told. */
type Read = { request: RestoreRequest; preview?: RestorePreview; error?: string };

/** Asks before restoring files to before a prompt, showing what that changes. Closed while `request` is null. */
export function RestoreDialog({ request, onClose }: { request: RestoreRequest | null; onClose: () => void }) {
    const shown = useLastNonNull(request);
    const [read, setRead] = useState<Read | null>(null);

    useEffect(() => {
        if (!request) return;
        let stale = false;
        gitApi.restorePreview(request.chatId, request.promptId).then(
            (preview) => !stale && setRead({ request, preview }),
            (e: unknown) => !stale && setRead({ request, error: errorMessage(e, "Couldn't read the checkpoint.") })
        );
        return () => {
            stale = true;
        };
    }, [request]);

    const { preview, error } = read && read.request === shown ? read : {};
    const patch = preview?.changes.patch ?? "";
    const files = useMemo(() => parsePatch(patch), [patch]);
    const deleted = files.filter((f) => f.diff.type === "deleted").length;
    const moved = preview && preview.branch !== preview.branchNow;

    return (
        <ConfirmDialog
            open={request !== null}
            title="Restore files to before this prompt?"
            confirmLabel="Restore files"
            focusCancel
            disabled={files.length === 0}
            onConfirm={async () => {
                if (shown) await restoreCheckpoint(shown.chatId, shown.cwd, shown.promptId);
            }}
            onClose={onClose}
        >
            {error ? (
                <p className="text-danger">{error}</p>
            ) : !preview ? (
                <Skeleton.Group label="Reading the checkpoint" className="flex flex-col gap-2 py-1">
                    <Skeleton className="h-3.5 w-full rounded-sm" />
                    <Skeleton className="h-3.5 w-3/4 rounded-sm" />
                    <Skeleton className="h-3.5 w-1/2 rounded-sm" />
                </Skeleton.Group>
            ) : files.length === 0 ? (
                <p>The files are already as they were before this prompt.</p>
            ) : (
                <>
                    <p>
                        {files.length === 1 ? "1 file goes" : `${files.length} files go`} back to how{" "}
                        {files.length === 1 ? "it was" : "they were"}, including edits made since by you or other chats
                        {deleted > 0 && `; ${deleted} added since will be deleted`}. The conversation and any commits
                        stay as they are; the agent is told with your next prompt.
                    </p>
                    {moved && (
                        <p className="mt-2 flex gap-1.5 text-warning">
                            <WarningIcon className="mt-0.5 size-4 shrink-0" />
                            <span>
                                This was on {preview.branch ?? "a detached HEAD"}; its files will be written over{" "}
                                {preview.branchNow ?? "a detached HEAD"}, which is checked out now.
                            </span>
                        </p>
                    )}
                    <FileList files={files} />
                </>
            )}
        </ConfirmDialog>
    );
}
