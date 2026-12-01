import { useEffect } from "react";
import { create } from "zustand";
import { useWorking } from "@/features/chats/store";
import { checkAllOnDisk } from "@/features/editor";
import { gitApi } from "@/features/git/api";
import { git } from "@/features/git/store";
import { errorMessage } from "@/lib/errors";
import { onWindowFocus } from "@/lib/windowFocus";
import { toast } from "@/ui";
import type { GitChanges } from "@/proto";
import { parsePatch, type Changed } from "./patchFiles";
import { rereadChanges, type ChangesState } from "./useChanges";

/*
 * What chats' turns changed in their checkouts, and putting files back. The
 * engine keeps a checkpoint of the checkout as each turn starts and ends
 * (`crates/engine/src/checkpoints.rs`).
 */

type Entry = {
    /** Undefined until first read; null when there's no checkpoint of the turn. */
    changes: GitChanges | null | undefined;
    error: string | null;
    loading: boolean;
};

const BLANK: Entry = { changes: undefined, error: null, loading: false };

/** A turn: the one `messageId` replies in, else the chat's latest. */
type Turn = { chatId: string; messageId?: string };

const keyOf = ({ chatId, messageId }: Turn) => `${chatId}/${messageId ?? ""}`;

/** The turns shown, by `keyOf`. */
const useTurnStore = create<{ turns: Record<string, Entry> }>()(() => ({ turns: {} }));

function patchEntry(key: string, patch: Partial<Entry>) {
    useTurnStore.setState((s) => ({ turns: { ...s.turns, [key]: { ...(s.turns[key] ?? BLANK), ...patch } } }));
}

/** The read running per turn, and whether something asked for another meanwhile. */
const reads = new Map<string, { again: boolean }>();

/** Mounted readers' turns, for `rereadTurns`. */
const shown = new Set<Turn>();

/** Reads the turn's changes again. One read at a time per turn: one asked for meanwhile runs after it. */
function refreshTurn(turn: Turn) {
    const key = keyOf(turn);
    const running = reads.get(key);
    if (running) {
        running.again = true;
        return;
    }
    const read = { again: false };
    reads.set(key, read);
    patchEntry(key, { loading: true });
    gitApi
        .turnChanges(turn.chatId, turn.messageId)
        .then(
            (next) => {
                const prev = useTurnStore.getState().turns[key]?.changes;
                // The same patch keeps its object, so nothing re-parses.
                const same = prev && next && prev.patch === next.patch && prev.root === next.root;
                patchEntry(key, { changes: same ? prev : next, error: null, loading: false });
            },
            (e: unknown) => patchEntry(key, { error: errorMessage(e, "Couldn't read the turn's changes."), loading: false })
        )
        .finally(() => {
            reads.delete(key);
            if (read.again) refreshTurn(turn);
        });
}

/**
 * What a turn of the chat changed, read on mount and again when the window
 * regains focus, a turn of the chat starts or ends, or a `refresh`. Never
 * polled: while the turn runs each read goes over the whole checkout.
 */
export function useTurnChanges(chatId: string, messageId?: string): ChangesState {
    const entry = useTurnStore((s) => s.turns[keyOf({ chatId, messageId })]) ?? BLANK;
    const working = useWorking(chatId);

    useEffect(() => {
        refreshTurn({ chatId, messageId });
    }, [chatId, messageId, working]);

    useEffect(() => {
        const turn = { chatId, messageId };
        shown.add(turn);
        const stopFocus = onWindowFocus(() => refreshTurn(turn));
        return () => {
            shown.delete(turn);
            stopFocus();
        };
    }, [chatId, messageId]);

    return { ...entry, refresh: () => refreshTurn({ chatId, messageId }) };
}

/** The files the chat's latest turn changed. */
export async function readTurn(chatId: string): Promise<Changed[]> {
    return parsePatch((await gitApi.turnChanges(chatId))?.patch ?? "");
}

/** Files behind everything that shows them just changed. */
function filesChanged(chatId: string, cwd: string) {
    for (const turn of [...shown]) if (turn.chatId === chatId) refreshTurn(turn);
    rereadChanges();
    void git.refresh(cwd, true);
    checkAllOnDisk();
}

/** Puts files back with `restore`, and offers to take that back. */
async function putBack(chatId: string, cwd: string, title: string, restore: () => Promise<string[]>) {
    let paths: string[];
    try {
        paths = await restore();
    } finally {
        // A failure may still have put some files back.
        filesChanged(chatId, cwd);
    }
    const id = toast.success({
        title,
        description: `${paths.length} ${paths.length === 1 ? "file" : "files"} put back.`,
        timeout: 12_000,
        actionProps: {
            children: "Take it back",
            onClick: () => {
                toast.close(id);
                void gitApi
                    .undoRestore(chatId)
                    .catch((error: unknown) =>
                        toast.error({ title: "Couldn't take it back", description: errorMessage(error) })
                    )
                    .finally(() => filesChanged(chatId, cwd));
            }
        }
    });
}

/** What to undo: a chat's latest turn, whole or some of its files. */
export type RevertRequest = {
    chatId: string;
    /** The chat's folder, whose checkout is read again afterwards. */
    cwd: string;
    files: Changed[];
    /** Every file the turn changed, rather than just `files`. */
    whole: boolean;
};

/** Undoes `request`, then reads again everything that shows those files. */
export function revertTurn({ chatId, cwd, files, whole }: RevertRequest) {
    const paths = whole
        ? undefined
        : files.flatMap(({ diff }) => (diff.prevName ? [diff.name, diff.prevName] : [diff.name]));
    return putBack(chatId, cwd, "Changes undone", () => gitApi.revertTurn(chatId, paths));
}

/** Puts `cwd`'s checkout back to how the chat's prompt `promptId` found it. */
export function restoreCheckpoint(chatId: string, cwd: string, promptId: string) {
    return putBack(chatId, cwd, "Files restored", () => gitApi.restoreCheckpoint(chatId, promptId));
}
