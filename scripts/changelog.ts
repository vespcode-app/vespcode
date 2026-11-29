/**
 * The patch notes in CHANGELOG.md, which the app bundles (the dock's `?`)
 * and each release carries to the updater:
 *
 *   bun run changelog                  drafts `## Unreleased` from the feat: and
 *                                      fix: commits since the last release
 *   bun run changelog notes 0.3.0      prints that release's notes (the release
 *                                      workflow's release body)
 *
 * `scripts/release.ts` turns `## Unreleased` into the new version's section.
 */
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CHANGELOG = join(dirname(fileURLToPath(import.meta.url)), "..", "CHANGELOG.md");
const UNRELEASED = "Unreleased";

type Section = { version: string; start: number; end: number; body: string };

/** Each `## <version>` section: its heading's line, the line after its last, its body. */
function sections(lines: string[]): Section[] {
    const heads = lines.flatMap((line, i) => {
        const m = /^##\s+(\S+)/.exec(line);
        return m ? [{ version: m[1], start: i }] : [];
    });
    return heads.map((h, i) => {
        const end = heads[i + 1]?.start ?? lines.length;
        return { ...h, end, body: lines.slice(h.start + 1, end).join("\n").trim() };
    });
}

/** `version`'s notes, without the heading; empty when there are none. */
export function notesOf(text: string, version: string): string {
    return sections(text.split(/\r?\n/)).find((s) => s.version === version)?.body ?? "";
}

const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * `text` with `## Unreleased` released as `version`. A pre-release gets a
 * copy and leaves it in place to keep growing; a stable release takes it
 * over, folds away its own pre-releases' sections and opens a fresh one.
 */
export function release(text: string, version: string): string {
    const lines = text.split(/\r?\n/);
    const all = sections(lines);
    const unreleased = all.find((s) => s.version === UNRELEASED);
    if (!unreleased?.body) {
        throw new Error("Write this release's notes under `## Unreleased` in CHANGELOG.md first (`bun run changelog` drafts them).");
    }
    const heading = `## ${version} — ${today()}`;
    const section = [heading, "", unreleased.body, ""];

    if (version.includes("-")) {
        lines.splice(unreleased.end, 0, ...section);
        return lines.join("\n");
    }
    // From the bottom up, so earlier indices stay put.
    const base = version.replace(/-.*/, "");
    for (const s of [...all].reverse()) {
        if (s.version.startsWith(`${base}-`)) lines.splice(s.start, s.end - s.start);
    }
    lines.splice(unreleased.start, unreleased.end - unreleased.start, `## ${UNRELEASED}`, "", ...section);
    return lines.join("\n");
}

const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dirname(CHANGELOG), encoding: "utf8" }).trim();

/** The notes' lines the feat: and fix: commits since the last stable release would make. */
function draft(): { New: string[]; Fixed: string[] } {
    const since = git("describe", "--tags", "--abbrev=0", "--match", "v*", "--exclude", "*-*");
    const out = { New: [] as string[], Fixed: [] as string[] };
    for (const subject of git("log", "--reverse", "--format=%s", `${since}..HEAD`).split("\n")) {
        const m = /^(feat|fix)(\([^)]*\))?!?:\s*(.+)$/.exec(subject);
        if (!m) continue;
        const text = m[3].charAt(0).toUpperCase() + m[3].slice(1).replace(/\.$/, "");
        out[m[1] === "feat" ? "New" : "Fixed"].push(`- ${text}`);
    }
    return out;
}

async function main() {
    const text = await readFile(CHANGELOG, "utf8");
    const [command, version] = process.argv.slice(2);

    if (command === "notes") {
        if (!version) throw new Error("Usage: bun run changelog notes <version>");
        console.log(notesOf(text, version.replace(/^v/, "")));
        return;
    }
    if (command) throw new Error(`Unknown command ${command}. Try \`bun run changelog\` or \`bun run changelog notes <version>\`.`);

    const { New, Fixed } = draft();
    const current = notesOf(text, UNRELEASED);
    const missing = (items: string[]) => items.filter((item) => !current.includes(item.slice(2)));
    const body = [
        ...(missing(New).length ? ["### New", "", ...missing(New), ""] : []),
        ...(missing(Fixed).length ? ["### Fixed", "", ...missing(Fixed), ""] : [])
    ];
    if (!body.length) {
        console.log("Nothing new since the last release's notes.");
        return;
    }
    // Notes someone's written are theirs: what's missing is only printed, for them to fold in.
    if (current) {
        console.log(
            `## ${UNRELEASED} already has notes, so it's left alone. Commits whose subject it doesn't quote, to check it against:\n\n${body.join("\n")}`
        );
        return;
    }
    const lines = text.split(/\r?\n/);
    const unreleased = sections(lines).find((s) => s.version === UNRELEASED);
    if (unreleased) lines.splice(unreleased.start, unreleased.end - unreleased.start, `## ${UNRELEASED}`, "", ...body);
    else {
        const first = sections(lines)[0]?.start ?? lines.length;
        lines.splice(first, 0, `## ${UNRELEASED}`, "", ...body);
    }
    await writeFile(CHANGELOG, lines.join("\n"));
    console.log(`Drafted ## ${UNRELEASED} in CHANGELOG.md from the commits since the last release. Edit it into notes worth reading.`);
}

// Run, not imported (`release.ts` imports it).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    });
}
