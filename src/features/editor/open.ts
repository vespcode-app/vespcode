import { panelTabs, usePanelTabsStore } from "@/features/panel-tabs/store";
import { showPanel } from "@/layout/store";
import { baseName } from "@/lib/paths";
import type { LinePosition } from "./documents";
import { loadDocuments } from "./lazy";

const isOpen = (id: string) => usePanelTabsStore.getState().tabs.some((t) => t.id === id);

/**
 * Opens `path` (relative to `cwd`) in a file tab, the one it's already in if
 * any, bringing the tabs panel up if it's away, and moves focus into it;
 * with `at`, the cursor goes to that line. The tab's id.
 */
export function openFileTab(cwd: string, path: string, at?: LinePosition): string {
    const open = usePanelTabsStore
        .getState()
        .tabs.find((t) => t.kind === "file" && t.file?.cwd === cwd && t.file.path === path);
    let id: string;
    if (open) {
        id = open.id;
        panelTabs.select(id);
    } else {
        id = panelTabs.open({ kind: "file", title: baseName(path), detail: path, file: { cwd, path } });
    }
    showPanel("tabs");
    void loadDocuments().then((docs) => {
        // Closed while the editor loaded.
        if (!isOpen(id)) return;
        if (!open) void docs.openDoc(id, cwd, path);
        if (at) docs.revealLine(id, at);
        docs.focusWhenShown(id);
    });
    return id;
}
