import { isEmpty, Notes, parseNotes } from "@/features/changelog";
import { ConfirmDialog } from "@/ui";
import { install, useUpdaterStore } from "./store";

/**
 * Asks before installing: the restart stops any running agents. Confirming
 * starts the install and closes; its progress shows on the top bar's icon.
 * The release's notes (its `CHANGELOG.md` section) show above, when it has some.
 */
export function UpdateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const state = useUpdaterStore((s) => s.state);
    const version = state.phase === "none" ? null : state.update.version;
    const raw = state.phase === "none" ? null : state.update.notes;
    const notes = raw ? parseNotes(raw) : null;

    return (
        <ConfirmDialog
            open={open}
            onClose={onClose}
            title={version ? `Update to VespCode ${version}?` : "Update VespCode?"}
            confirmLabel="Update"
            variant="default"
            onConfirm={async () => void install()}
        >
            {notes && !isEmpty(notes) && (
                <div className="-mx-4 mb-3 max-h-72 overflow-y-auto border-y border-border px-4 py-3">
                    <Notes notes={notes} wrap className="gap-4" />
                </div>
            )}
            <p className="text-sm text-muted">VespCode will restart. Running agents are stopped.</p>
        </ConfirmDialog>
    );
}
