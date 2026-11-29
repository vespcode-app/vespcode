import type { CSSProperties } from "react";
import type { LanguageSupport } from "@codemirror/language";
import { highlightCode, tagHighlighter } from "@lezer/highlight";
import { languageNamed } from "@/features/editor/language";
import { HIGHLIGHT_SPECS } from "@/features/editor/theme";

type Parser = LanguageSupport["language"]["parser"];

/** A run of code in one style; `style` is absent for plain text. */
export type CodeSpan = { text: string; style?: CSSProperties };

/** Code past this many characters stays plain. */
const LIMIT = 50_000;

/** The editor's syntax colours; a class is the index of its spec. */
const highlighter = tagHighlighter(HIGHLIGHT_SPECS.map(({ tag }, index) => ({ tag, class: String(index) })));

const styles = HIGHLIGHT_SPECS.map(
    ({ color, fontWeight, fontStyle, textDecoration }): CSSProperties => ({
        ...(color && { color }),
        ...(fontWeight && { fontWeight }),
        ...(fontStyle && { fontStyle }),
        ...(textDecoration && { textDecoration })
    })
);
const combined = new Map<string, CSSProperties>();

/** The style of a token's classes (the later one wins). */
function styleOf(classes: string): CSSProperties {
    let style = combined.get(classes);
    if (!style) {
        style = {};
        for (const index of classes.split(" ")) Object.assign(style, styles[Number(index)]);
        combined.set(classes, style);
    }
    return style;
}

const parsers = new Map<string, Promise<Parser | null>>();

/** The parser for a fence's language, or null when it's unknown or fails to load; one promise per name, for `use`. */
export function parserFor(name: string): Promise<Parser | null> {
    let parser = parsers.get(name);
    if (!parser) {
        parser = languageNamed(name).then(
            (support) => support?.language.parser ?? null,
            () => null
        );
        parsers.set(name, parser);
    }
    return parser;
}

/** `code` in runs of one style. */
export function highlight(code: string, parser: Parser): CodeSpan[] {
    if (code.length > LIMIT) return [{ text: code }];
    const spans: CodeSpan[] = [];
    const add = (text: string, classes: string) => {
        const style = classes ? styleOf(classes) : undefined;
        const last = spans.at(-1);
        if (last && last.style === style) last.text += text;
        else spans.push({ text, style });
    };
    highlightCode(code, parser.parse(code), highlighter, add, () => add("\n", ""));
    return spans;
}
