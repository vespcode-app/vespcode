import * as icons from "virtual:file-icons";
import { baseName } from "./paths";

/**
 * File and folder icons from `material-icon-theme`, resolved the way VS Code
 * resolves them from the theme's manifest: an exact file (or folder) name
 * first, then the longest matching extension — `d.ts` before `ts` — and
 * otherwise the generic icon.
 *
 * The tables come packed from `virtual:file-icons` (`scripts/fileIconsPlugin.ts`),
 * unpacked on first use. Every SVG is its own asset and only its URL is
 * bundled, so an icon costs a request the first time it is drawn and nothing
 * before. The light and high-contrast variants are left out; the app is
 * always dark.
 */

type Table = Map<string, number>;
let tables: { fileNames: Table; fileExtensions: Table; folderNames: Table } | undefined;

function unpack(packed: string[]): Table {
    const table: Table = new Map();
    packed.forEach((names, icon) => {
        if (names) for (const name of names.split(icons.separator)) table.set(name, icon);
    });
    return table;
}

function getTables() {
    tables ??= {
        fileNames: unpack(icons.fileNames),
        fileExtensions: unpack(icons.fileExtensions),
        folderNames: unpack(icons.folderNames)
    };
    return tables;
}

/** The last segment of a name or path, lowercased as the manifest's keys are. */
const keyOf = (name: string) => baseName(name).toLowerCase();

/** The icon for a file. */
function fileIcon(name: string): number {
    const { fileNames, fileExtensions } = getTables();
    const base = keyOf(name);
    const exact = fileNames.get(base);
    if (exact !== undefined) return exact;
    // `a.test.ts` tries `test.ts`, then `ts`: longest extension first.
    for (let dot = base.indexOf("."); dot !== -1; dot = base.indexOf(".", dot + 1)) {
        const icon = fileExtensions.get(base.slice(dot + 1));
        if (icon !== undefined) return icon;
    }
    return icons.file;
}

function folderIcon(name: string, open: boolean): number {
    const closed = getTables().folderNames.get(keyOf(name)) ?? icons.folder;
    return open ? icons.openOf[closed] : closed;
}

export type FileIconOptions = {
    /** Resolve as a folder rather than a file. */
    folder?: boolean;
    /** For a folder: the expanded variant. */
    open?: boolean;
};

/** URL of the icon for a file or folder name (or path). */
export function fileIconUrl(name: string, { folder, open = false }: FileIconOptions = {}): string {
    return icons.urls[folder ? folderIcon(name, open) : fileIcon(name)] ?? "";
}
