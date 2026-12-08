import { startTransition, useEffect, useState } from "react";
import { hasPlace } from "./places";

/** How many of a chat's latest messages draw as it opens. */
const FIRST = 16;
/** How many older ones come in behind them at a time. */
const BATCH = 24;

/** A chat left scrolled up its thread draws whole: its place counts every block above it. */
const firstCount = (chatId: string | undefined) => (hasPlace(chatId) ? Infinity : FIRST);

/**
 * Where a chat's drawn messages start. A long chat opens with its latest
 * ones; the older ones come in above them a batch at a time, each in a
 * transition, so opening it never holds the app up for the whole thread.
 */
export function useTranscriptTail(chatId: string | undefined, total: number): number {
    const [shown, setShown] = useState(() => ({ chatId, count: firstCount(chatId) }));
    let count = shown.count;
    if (shown.chatId !== chatId) {
        count = firstCount(chatId);
        setShown({ chatId, count });
    }
    const more = count < total;
    useEffect(() => {
        if (!more) return;
        const timer = setTimeout(() =>
            startTransition(() =>
                setShown((s) => (s.chatId === chatId ? { chatId, count: s.count + BATCH } : s))
            )
        );
        return () => clearTimeout(timer);
    }, [chatId, count, more]);
    return Math.max(0, total - count);
}
