import { useEffect } from "react";
import { useChatsStore, workDir } from "@/features/chats";
import { panelTabs, usePanelTabsStore } from "@/features/panel-tabs/store";
import { onWindowFocus } from "@/lib/windowFocus";
import { checkAllOnDisk, loadedDocuments, whenDocumentsLoad } from "./lazy";

/**
 * File tabs' editors: a tab with unsaved changes saves before it closes (a
 * failed save keeps it open, saying so), its dirty dot follows its doc, a
 * closed tab's doc is dropped, and open files are read again when they may
 * have changed on disk: the window regaining focus, an agent's turn ending
 * in their folder, their tab being shown. Mount once, at the root. Docs
 * only exist once the editor has loaded (`./lazy`), so until then there's
 * nothing to do.
 */
export function useEditorRuntime() {
    useEffect(() => {
        panelTabs.setCloseGuard((tab) => {
            const docs = loadedDocuments();
            if (!docs?.getDoc(tab.id)?.dirty) return false;
            void docs.save(tab.id).then((saved) => {
                if (saved) {
                    panelTabs.close(tab.id);
                } else {
                    docs.blockClose(tab.id);
                    panelTabs.select(tab.id);
                }
            });
            return true;
        });

        let stopDocs = () => {};
        const stopWaiting = whenDocumentsLoad(({ useDocsStore }) => {
            stopDocs = useDocsStore.subscribe((state, previous) => {
                if (state.docs === previous.docs) return;
                for (const tab of usePanelTabsStore.getState().tabs) {
                    const dirty = state.docs[tab.id]?.dirty;
                    if (dirty !== undefined && dirty !== !!tab.dirty) panelTabs.update(tab.id, { dirty });
                }
            });
        });

        const stopTabs = usePanelTabsStore.subscribe((state, previous) => {
            const docs = loadedDocuments();
            if (!docs) return;
            if (state.tabs !== previous.tabs) {
                const open = new Set(state.tabs.map((t) => t.id));
                for (const id of Object.keys(docs.useDocsStore.getState().docs)) if (!open.has(id)) docs.dropDoc(id);
            }
            if (state.activeId && state.activeId !== previous.activeId) void docs.checkDisk(state.activeId);
        });

        const stopFocus = onWindowFocus(() => checkAllOnDisk());

        const stopChats = useChatsStore.subscribe((state, previous) => {
            for (const chat of state.chats) {
                const was = previous.sessions[chat.id]?.working;
                if (was && !state.sessions[chat.id]?.working) checkAllOnDisk(workDir(chat));
            }
        });

        return () => {
            panelTabs.setCloseGuard(null);
            stopWaiting();
            stopDocs();
            stopTabs();
            stopFocus();
            stopChats();
        };
    }, []);
}
