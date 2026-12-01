import { ConfirmDialog, useLastNonNull } from "@/ui";
import { FileList } from "./FileList";
import { revertTurn, type RevertRequest } from "./turn";

/** Asks before undoing a turn's changes. Closed while `request` is null. */
export function RevertTurnDialog({ request, onClose }: { request: RevertRequest | null; onClose: () => void }) {
    const shown = useLastNonNull(request);
    const files = shown?.files ?? [];
    const one = files.length === 1 ? files[0] : undefined;
    const added = files.filter((f) => f.diff.type === "new").length;

    return (
        <ConfirmDialog
            open={request !== null}
            title={shown?.whole ? "Undo this turn's changes?" : "Undo this file's changes?"}
            confirmLabel="Undo changes"
            focusCancel
            onConfirm={async () => {
                if (shown) await revertTurn(shown);
            }}
            onClose={onClose}
        >
            <p>
                {one ? (
                    <>
                        <span className="font-medium break-all text-text">{one.diff.name}</span>{" "}
                        {one.diff.type === "new"
                            ? "was added this turn and will be deleted."
                            : "goes back to how it was before the turn."}
                    </>
                ) : (
                    <>
                        {files.length} files go back to how they were before the turn
                        {added > 0 && `; the ${added} it added will be deleted`}.
                    </>
                )}{" "}
                Edits made to {one ? "it" : "them"} since go too. The agent is told with your next prompt.
            </p>
            {!one && files.length > 0 && <FileList files={files} />}
        </ConfirmDialog>
    );
}
