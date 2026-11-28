import { useEffect } from "react";
import { usePanelTabsStore } from "@/features/panel-tabs/store";
import { useSettingsStore } from "@/features/settings/store";
import { useShortcut } from "@/keybindings";
import { openTerminal } from "./open";
import { useTerminalOptions } from "./options";
import { configureTerminals, disposeSession, sessionIds } from "./sessions";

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
                const open = new Set(state.tabs.map((t) => t.id));
                for (const id of sessionIds()) if (!open.has(id)) disposeSession(id);
            }),
        []
    );
}
