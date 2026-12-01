import { rankBy } from "@/lib/fuzzy";
import type { PaletteGroup } from "./items";

/** The most rows a group shows while searching, unless it says otherwise. */
const GROUP_LIMIT = 8;

const isWordChar = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);

const WORD_START = 60;

/** How well one word of the query fits a label: at its start, at a word's start, inside one; null for not at all. */
function wordScore(word: string, label: string): number | null {
    let at = label.indexOf(word);
    if (at < 0) return null;
    if (at === 0) return 100;
    for (; at >= 0; at = label.indexOf(word, at + 1)) {
        if (!isWordChar(label[at - 1])) return WORD_START;
    }
    return 30;
}

/**
 * How well `query` fits an item, null when it doesn't: each of its words has
 * to be in the label or, worth less, start one of `words`. Not letter by
 * letter as for paths: in titles that finds nearly anything.
 */
export function scoreItem(query: string, label: string, words = ""): number | null {
    const name = label.toLowerCase();
    const others = words.toLowerCase();
    const asked = query.toLowerCase().split(/\s+/).filter(Boolean);
    let total = 0;
    for (const word of asked) {
        const score = wordScore(word, name) ?? ((wordScore(word, others) ?? 0) >= WORD_START ? 10 : null);
        if (score === null) return null;
        total += score;
    }
    // Typed as it's written; then the shorter label is the closer one.
    const whole = name.startsWith(asked.join(" ")) ? 20 : 0;
    return total / Math.max(1, asked.length) + whole - label.length * 0.01;
}

/**
 * The groups with only what `query` finds, best first, and the group with the
 * best match first; in the order they came when a label's length is the only difference.
 */
export function searchGroups(query: string, groups: PaletteGroup[]): PaletteGroup[] {
    const found = groups.map((group) => {
        const score = (item: PaletteGroup["items"][number]) => scoreItem(query, item.label, item.words);
        const items = rankBy(group.items, score, group.limit ?? GROUP_LIMIT);
        return { group: { ...group, items }, best: items.length ? Math.round(score(items[0]!)!) : 0 };
    });
    return found
        .filter(({ group }) => group.items.length > 0)
        .sort((a, b) => b.best - a.best)
        .map(({ group }) => group);
}
