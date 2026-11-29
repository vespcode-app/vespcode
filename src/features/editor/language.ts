import { LanguageDescription, type LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { baseName } from "@/lib/paths";

/** `path`'s language by its file name (loaded on first use), or null when it's unknown. */
export async function languageOf(path: string): Promise<LanguageSupport | null> {
    const description = LanguageDescription.matchFilename(languages, baseName(path));
    if (!description) return null;
    return description.support ?? (await description.load());
}

/** Names agents give code fences that CodeMirror doesn't know. */
const ALIASES = new Map([
    ["jsonc", "json"],
    ["console", "shell"],
    ["shellsession", "shell"],
    ["shell-session", "shell"]
]);

/** Fences of plain text (`.text` is LaTeX's extension). */
const PLAIN = new Set(["text", "txt", "plain", "plaintext"]);

/** The language a code fence names (`ts`, `python`, or an extension), loaded on first use, or null when it's unknown. */
export async function languageNamed(name: string): Promise<LanguageSupport | null> {
    if (PLAIN.has(name)) return null;
    const known = ALIASES.get(name) ?? name;
    const description =
        LanguageDescription.matchLanguageName(languages, known, false) ??
        LanguageDescription.matchFilename(languages, `code.${known}`);
    if (!description) return null;
    return description.support ?? (await description.load());
}
