/**
 * `virtual:file-icons`: the lookup tables `src/lib/fileIcons.ts` needs from
 * material-icon-theme's manifest, made at build time. The manifest is about
 * 1 MB of JSON, most of it light and high-contrast variants and per-name
 * expanded-folder entries; what's kept is each icon's names packed into one
 * string, and one URL per icon.
 *
 * Every icon is imported `?url&no-inline`: under Vite's inline limit an SVG
 * would otherwise become a data URL in the main chunk, all 1,100 of them.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

const ID = "virtual:file-icons";
const RESOLVED = `\0${ID}`;
/** Joins an icon's names; no name in the manifest has one. */
const SEPARATOR = "|";

type Table = Record<string, string>;
type Manifest = {
    iconDefinitions: Record<string, { iconPath: string }>;
    file: string;
    folder: string;
    folderExpanded: string;
    fileNames: Table;
    fileExtensions: Table;
    folderNames: Table;
    folderNamesExpanded: Table;
};

export function fileIcons(): Plugin {
    const manifestPath = createRequire(import.meta.url).resolve("material-icon-theme/dist/material-icons.json");
    return {
        name: "vespcode:file-icons",
        resolveId: (id) => (id === ID ? RESOLVED : undefined),
        load(id) {
            if (id !== RESOLVED) return;
            this.addWatchFile(manifestPath);
            return generate(JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest);
        }
    };
}

function generate(manifest: Manifest): string {
    const icons: string[] = [];
    const indexes = new Map<string, number>();
    const indexOf = (icon: string) => {
        let index = indexes.get(icon);
        if (index === undefined) {
            if (!manifest.iconDefinitions[icon]) throw new Error(`[file-icons] no definition for "${icon}"`);
            index = icons.push(icon) - 1;
            indexes.set(icon, index);
        }
        return index;
    };

    /** Per icon (by index), its names in `table` joined by `SEPARATOR`. */
    const pack = (table: Table) => {
        const names: string[][] = [];
        for (const [name, icon] of Object.entries(table)) {
            if (name.includes(SEPARATOR)) throw new Error(`[file-icons] "${name}" has a "${SEPARATOR}"`);
            (names[indexOf(icon)] ??= []).push(name);
        }
        return Array.from({ length: icons.length }, (_, i) => names[i]?.join(SEPARATOR) ?? "");
    };

    const file = indexOf(manifest.file);
    const fileNames = pack(manifest.fileNames);
    const fileExtensions = pack(manifest.fileExtensions);
    const folderNames = pack(manifest.folderNames);

    // An expanded folder's icon follows from its closed one: kept per closed icon, not per name.
    const openOf: number[] = [];
    const pair = (closed: string, open: string) => {
        const [c, o] = [indexOf(closed), indexOf(open)];
        if (openOf[c] !== undefined && openOf[c] !== o) {
            throw new Error(`[file-icons] "${closed}" opens as both "${icons[openOf[c]]}" and "${open}"`);
        }
        openOf[c] = o;
    };
    pair(manifest.folder, manifest.folderExpanded);
    for (const [name, closed] of Object.entries(manifest.folderNames)) {
        const open = manifest.folderNamesExpanded[name];
        if (!open) throw new Error(`[file-icons] folder "${name}" has no expanded icon`);
        pair(closed, open);
    }

    // Icons sharing a file share an import.
    const files = new Map<string, string>();
    const urls = icons.map((icon) => {
        const path = manifest.iconDefinitions[icon].iconPath;
        const name = path.slice(path.lastIndexOf("/") + 1);
        let binding = files.get(name);
        if (!binding) {
            binding = `i${files.size}`;
            files.set(name, binding);
        }
        return binding;
    });

    const json = JSON.stringify;
    return [
        ...[...files].map(([name, binding]) => `import ${binding} from ${json(`material-icon-theme/icons/${name}?url&no-inline`)};`),
        `export const urls = [${urls.join(",")}];`,
        `export const separator = ${json(SEPARATOR)};`,
        `export const file = ${file};`,
        `export const folder = ${indexOf(manifest.folder)};`,
        `export const openOf = ${json(Array.from(openOf, (o) => o ?? -1))};`,
        `export const fileNames = ${json(fileNames)};`,
        `export const fileExtensions = ${json(fileExtensions)};`,
        `export const folderNames = ${json(folderNames)};`
    ].join("\n");
}
