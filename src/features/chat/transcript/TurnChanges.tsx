import { use, useState, type ReactNode } from "react";
import { ArrowUUpLeftIcon, GitDiffIcon } from "@phosphor-icons/react";
import { openTurnChangesTab, readTurn, RevertTurnDialog, type RevertRequest } from "@/features/changes";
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
 * A reply's footer around its own buttons (`children`: copy, fork): first
 * what its turn changed in the checkout ("3 files +12 −4", opening those
 * changes in a diff tab), a hairline, the buttons, and, for the latest, an
 * undo that puts every file back as the turn found it. Undone changes are
 * struck out. Just the buttons when it changed nothing.
 */
export function TurnChanges({
    turn: { chatId, checkpoint, number, latest },
    children
}: {
    turn: ReplyTurn;
    children?: ReactNode;
}) {
    const cwd = use(ChatCwd);
    const [revert, setRevert] = useState<RevertRequest | null>(null);
    const [reading, setReading] = useState(false);
    const dialog = <RevertTurnDialog request={revert} onClose={() => setRevert(null)} />;
    const { files, additions, deletions, undone, messageId } = checkpoint;
    if (!cwd || files === 0) {
        return (
            <>
                {children}
                {dialog}
            </>
        );
    }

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
    const undo = latest && !undone;

    return (
        <>
            <ReplyAction
                tooltip={undone ? "Show this turn's changes (undone)" : "Show this turn's changes"}
                onClick={() => openTurnChangesTab(chatId, cwd, latest ? undefined : { messageId, number })}
                className="gap-1.5 px-1.5 text-xs tabular-nums"
            >
                <GitDiffIcon className="size-3.5 shrink-0" />
                <span className={undone ? "line-through opacity-70" : undefined}>
                    {files === 1 ? "1 file" : `${files} files`}
                </span>
                {undone ? (
                    <span>undone</span>
                ) : (
                    <>
                        {additions > 0 && <span className="text-success">+{additions}</span>}
                        {deletions > 0 && <span className="text-danger">−{deletions}</span>}
                    </>
                )}
            </ReplyAction>
            {/* The count apart from the buttons after it. */}
            {(children || undo) && <span aria-hidden className="mx-1.5 h-3.5 w-px shrink-0 bg-border" />}
            {children}
            {undo && (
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
