import { useEffect } from "react";
import { usePanelTabsStore } from "@/features/panel-tabs/store";
import { useSettingsStore } from "@/features/settings/store";
import { useShortcut } from "@/keybindings";
import { configureTerminals, loadedSessions } from "./lazy";
import { openTerminal } from "./open";
import { useTerminalOptions } from "./options";

/**
 * Terminal tabs: the new-terminal shortcut, the settings and theme applied
 * to every terminal as they change, and a terminal's shell hung up once its
 * tab closes. Mount once, at the root.
 */
export function useTerminalRuntime() {
    const options = useTerminalOptions();
    const gpu = useSettingsStore((s) => s.settings.terminal.gpuAcceleration);

    useShortcut("newTerminal", () => {
        openTerminal();
    });

    useEffect(() => {
        configureTerminals(options, gpu);
    }, [options, gpu]);

    useEffect(
        () =>
            usePanelTabsStore.subscribe((state) => {
                const sessions = loadedSessions();
                if (!sessions) return;
                const open = new Set(state.tabs.map((t) => t.id));
                for (const id of sessions.sessionIds()) if (!open.has(id)) sessions.disposeSession(id);
            }),
        []
    );
}
