import { useState } from "react";

/**
 * Which of a menu's `count` matches for `query` is highlighted, for the query
 * it was picked at: a new query starts back at the top.
 */
export function useHighlight(query: string | undefined, count: number): [number, (index: number) => void] {
    const [highlight, setHighlight] = useState({ query, index: 0 });
    const highlighted = highlight.query === query ? Math.min(highlight.index, Math.max(count - 1, 0)) : 0;
    return [highlighted, (index) => setHighlight({ query, index })];
}
