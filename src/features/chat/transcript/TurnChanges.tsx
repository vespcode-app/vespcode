import { use, useMemo, useState } from "react";
import { ArrowUUpLeftIcon, GitDiffIcon } from "@phosphor-icons/react";
import {
    LineCounts,
    openTurnChangesTab,
    parsePatch,
    RevertTurnDialog,
    useTurnChanges,
    type RevertRequest
} from "@/features/changes";
import { ChatCwd } from "./context";
import { ReplyAction } from "./ReplyAction";

/**
 * In the latest reply's footer: what the turn changed in the checkout
 * ("3 files +12 −4", opening those changes in a diff tab) and an undo that
 * puts every file back as the turn found it, set off from what's before
 * them in the footer by a hairline. Nothing while it changed
 * nothing, or no turn is recorded (none since launch, or outside a checkout).
 */
export function TurnChanges({ chatId }: { chatId: string }) {
    const cwd = use(ChatCwd);
    const { changes } = useTurnChanges(chatId);
    const patch = changes?.patch ?? "";
    const files = useMemo(() => parsePatch(patch), [patch]);
    const [revert, setRevert] = useState<RevertRequest | null>(null);
    const dialog = <RevertTurnDialog request={revert} onClose={() => setRevert(null)} />;
    if (!cwd || files.length === 0) return dialog;
    const additions = files.reduce((sum, f) => sum + f.additions, 0);
    const deletions = files.reduce((sum, f) => sum + f.deletions, 0);

    return (
        <>
            {/* Count and undo are one group, apart from the reply's own buttons. */}
            <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-border first:hidden" />
            <ReplyAction
                tooltip="Show this turn's changes"
                onClick={() => openTurnChangesTab(chatId, cwd)}
                className="gap-1.5 px-1.5 text-xs tabular-nums"
            >
                <GitDiffIcon className="size-3.5 shrink-0" />
                {files.length === 1 ? "1 file" : `${files.length} files`}
                <LineCounts additions={additions} deletions={deletions} />
            </ReplyAction>
            <ReplyAction
                tooltip="Undo this turn's changes"
                aria-label="Undo this turn's changes"
                onClick={() => setRevert({ chatId, cwd, files, whole: true })}
                className="size-6"
            >
                <ArrowUUpLeftIcon className="size-3.5" />
            </ReplyAction>
            {dialog}
        </>
    );
}
