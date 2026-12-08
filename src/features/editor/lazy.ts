/**
 * File tabs' code (CodeMirror and its languages) loads with the first file
 * tab, not at start-up. Until then there are no docs, so what acts on open
 * docs does nothing. Nothing outside the editor's own chunk imports
 * `./documents` but through here.
 */

type Documents = typeof import("./documents");

let documents: Documents | undefined;
let loading: Promise<Documents> | undefined;
const waiting = new Set<(documents: Documents) => void>();

/** The editor's docs, loading them the first time. */
export function loadDocuments(): Promise<Documents> {
    loading ??= import("./documents").then(
        (module) => {
            documents = module;
            for (const fn of waiting) fn(module);
            waiting.clear();
            return module;
        },
        (error: unknown) => {
            // Try again next time.
            loading = undefined;
            throw error;
        }
    );
    return loading;
}

/** The editor's docs if they've loaded; none are open otherwise. */
export const loadedDocuments = () => documents;

/** Calls `fn` once the docs have loaded (now, if they have). Returns a cancel. */
export function whenDocumentsLoad(fn: (documents: Documents) => void): () => void {
    if (documents) {
        fn(documents);
        return () => {};
    }
    waiting.add(fn);
    return () => waiting.delete(fn);
}

/** `checkDisk` for every open file (in `cwd`, when given). */
export const checkAllOnDisk = (cwd?: string) => documents?.checkAllOnDisk(cwd);

/** Follows a rename on disk: `cwd`'s open files at or under `from` are under `to` now. */
export const moveDocs = (cwd: string, from: string, to: string) => documents?.moveDocs(cwd, from, to);

/** Focuses the tab `id` once its content is on screen: its editor, else the tab. */
export function focusWhenShown(id: string) {
    void loadDocuments().then((d) => d.focusWhenShown(id));
}

/** The file tab's view, with the docs loaded first. */
export const loadFileTab = () => loadDocuments().then(() => import("./FileTab"));
