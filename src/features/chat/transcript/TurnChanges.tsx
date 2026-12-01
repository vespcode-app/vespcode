import { use, useState } from "react";
import { ArrowUUpLeftIcon, GitDiffIcon } from "@phosphor-icons/react";
import { LineCounts, openTurnChangesTab, readTurn, RevertTurnDialog, type RevertRequest } from "@/features/changes";
import { errorMessage } from "@/lib/errors";
import type { TurnCheckpoint } from "@/proto";
import { toast } from "@/ui";
import { ChatCwd } from "./context";
import { ReplyAction } from "./ReplyAction";

/** A reply's turn, for its footer. */
export type ReplyTurn = {
    chatId: string;
    checkpoint: TurnCheckpoint;
    /** Which of the chat's kept turns it is, from 1. */
    number: number;
    /** The chat's latest. */
    latest: boolean;
};

/**
 * In a reply's footer: what its turn changed in the checkout ("3 files
 * +12 −4", opening those changes in a diff tab) and, for the latest, an undo
 * that puts every file back as the turn found it, set off from what's before
 * them in the footer by a hairline. Undone changes are struck out. Nothing
 * when it changed nothing.
 */
export function TurnChanges({ turn: { chatId, checkpoint, number, latest } }: { turn: ReplyTurn }) {
    const cwd = use(ChatCwd);
    const [revert, setRevert] = useState<RevertRequest | null>(null);
    const [reading, setReading] = useState(false);
    const dialog = <RevertTurnDialog request={revert} onClose={() => setRevert(null)} />;
    const { files, additions, deletions, undone, messageId } = checkpoint;
    if (!cwd || files === 0) return dialog;

    const askRevert = async () => {
        setReading(true);
        try {
            setRevert({ chatId, cwd, files: await readTurn(chatId), whole: true });
        } catch (error) {
            toast.error({ title: "Couldn't read the turn's changes", description: errorMessage(error) });
        } finally {
            setReading(false);
        }
    };

    return (
        <>
            {/* Count and undo are one group, apart from the reply's own buttons. */}
            <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-border first:hidden" />
            <ReplyAction
                tooltip={undone ? "Show this turn's changes (undone)" : "Show this turn's changes"}
                onClick={() => openTurnChangesTab(chatId, cwd, latest ? undefined : { messageId, number })}
                className="gap-1.5 px-1.5 text-xs tabular-nums"
            >
                <GitDiffIcon className="size-3.5 shrink-0" />
                <span className={undone ? "line-through opacity-70" : undefined}>
                    {files === 1 ? "1 file" : `${files} files`}
                </span>
                {undone ? <span>undone</span> : <LineCounts additions={additions} deletions={deletions} />}
            </ReplyAction>
            {latest && !undone && (
                <ReplyAction
                    tooltip="Undo this turn's changes"
                    aria-label="Undo this turn's changes"
                    disabled={reading}
                    onClick={() => void askRevert()}
                    className="size-6"
                >
                    <ArrowUUpLeftIcon className="size-3.5" />
                </ReplyAction>
            )}
            {dialog}
        </>
    );
}
