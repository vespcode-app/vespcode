import type { BackgroundTask } from "@/proto";
import { currentFolder } from "@/features/changes/open";
import { panelTabs, usePanelTabsStore } from "@/features/panel-tabs/store";
import { settings } from "@/features/settings/store";
import { showPanel } from "@/layout/store";
import { tildifyHome } from "@/lib/home";
import { loadedSessions, loadSessions } from "./lazy";

type Sessions = NonNullable<ReturnType<typeof loadedSessions>>;

/** Where `terminal.startIn` says a new terminal starts: the open chat's folder (or the new-chat view's pick), or home. */
function startDir(): string | null {
    return settings.get().terminal.startIn === "home" ? null : currentFolder();
}

/**
 * Opens a terminal tab beside the shown one, bringing the tabs panel up if
 * it's away. `input` is typed at its prompt, not run: Enter is the user's.
 */
export function openTerminal(cwd: string | null = startDir(), input?: string) {
    const id = panelTabs.open({
        kind: "terminal",
        title: "Terminal",
        detail: cwd ? tildifyHome(cwd) : "~",
        terminal: { cwd }
    });
    void loadSessions().then((sessions) => {
        // Closed while xterm loaded.
        if (!usePanelTabsStore.getState().tabs.some((t) => t.id === id)) return;
        makeSession(sessions, id, cwd);
        if (input) sessions.typeInto(id, input);
    });
    showPanel("tabs");
    return id;
}

const makeSession = (sessions: Sessions, id: string, cwd: string | null) =>
    sessions.createSession(id, cwd, {
        onTitle: (title) => panelTabs.update(id, { title }),
        onClose: () => panelTabs.close(id)
    });

/**
 * Makes the terminal of a tab that came back after a restart, in the folder
 * it had; a no-op for one that has its own, or before the sessions have
 * loaded (its view loads them first).
 */
export function reviveTerminal(id: string) {
    const sessions = loadedSessions();
    const tab = usePanelTabsStore.getState().tabs.find((t) => t.id === id);
    if (sessions && tab?.kind === "terminal") makeSession(sessions, id, tab.terminal?.cwd ?? null);
}

/**
 * Shows chat `chatId`'s background shell `task` in an output tab (the one it
 * has, else a new one), bringing the tabs panel up if it's away. `command`
 * is what it runs.
 */
export function openTaskOutput(chatId: string, task: BackgroundTask, command?: string) {
    const path = task.outputFile;
    if (!path) return;
    panelTabs.reveal(
        (t) => t.output?.chatId === chatId && t.output.taskId === task.id,
        () => ({
            kind: "output",
            title: task.description || command || "Shell",
            detail: command,
            output: { chatId, taskId: task.id, path, command }
        })
    );
}
