/**
 * The patch notes' markdown (`CHANGELOG.md`, and an update's notes, which are
 * one release's section of it): `## <version> — <date>` starts a release,
 * `### <title>` a group of `- ` items. Nothing else of markdown is read but
 * inline `code`; loose paragraphs are skipped.
 */

export type NoteGroup = { title: string; items: string[] };

export type ReleaseNotes = { groups: NoteGroup[] };

export type Release = ReleaseNotes & {
    /** `0.2.0`, `0.3.0-beta.1`, or `Unreleased`. */
    version: string;
    /** `YYYY-MM-DD`, when released. */
    date?: string;
};

export const UNRELEASED = "Unreleased";

const RELEASE_HEADING = /^##\s+(\S+)(?:\s+[—–-]\s+(\d{4}-\d{2}-\d{2}))?\s*$/;

/** Every release in `text`, in file order (newest first). */
export function parseChangelog(text: string): Release[] {
    const releases: Release[] = [];
    let lines: string[] | null = null;
    let head: Pick<Release, "version" | "date"> | null = null;
    const flush = () => {
        if (head && lines) releases.push({ ...head, ...parseNotes(lines.join("\n")) });
    };
    for (const line of text.split(/\r?\n/)) {
        const match = RELEASE_HEADING.exec(line);
        if (match) {
            flush();
            head = { version: match[1], date: match[2] };
            lines = [];
        } else if (line.startsWith("# ")) {
            // The file's title: whatever follows, up to the first release, is about the file.
            flush();
            head = null;
            lines = null;
        } else {
            lines?.push(line);
        }
    }
    flush();
    return releases;
}

/** One release's notes: its groups of items. */
export function parseNotes(text: string): ReleaseNotes {
    const groups: NoteGroup[] = [];
    let group: NoteGroup | null = null;
    // Whether a further line carries on the last item.
    let inItem = false;

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (line.startsWith("### ")) {
            group = { title: line.slice(4).trim(), items: [] };
            groups.push(group);
            inItem = false;
        } else if (/^[-*]\s+/.test(line)) {
            // An item before any group: someone's loose list.
            if (!group) {
                group = { title: "", items: [] };
                groups.push(group);
            }
            group.items.push(line.replace(/^[-*]\s+/, ""));
            inItem = true;
        } else if (line && inItem && group && !line.startsWith("#")) {
            group.items[group.items.length - 1] += ` ${line}`;
        } else {
            inItem = false;
        }
    }
    return { groups: groups.filter((g) => g.items.length) };
}

export function isEmpty(notes: ReleaseNotes): boolean {
    return !notes.groups.length;
}

/** `text` split into plain runs and inline `code` runs (odd indices). */
export function inlineCode(text: string): string[] {
    return text.split("`");
}
