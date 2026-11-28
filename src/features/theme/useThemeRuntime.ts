import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/lib/platform";
import { useTheme, useThemesStore } from "./store";
import { applyTheme } from "./themes";

/**
 * Applies the theme setting, and re-reads the themes folder when the window
 * regains focus so a theme file edited outside shows up. Mount once, at the
 * root.
 */
export function useThemeRuntime() {
    const theme = useTheme();

    useEffect(() => {
        applyTheme(theme);
    }, [theme]);

    useEffect(() => {
        const { load } = useThemesStore.getState();
        void load();
        if (!isTauri) return;
        const unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
            if (payload) void load();
        });
        return () => {
            void unlisten.then((stop) => stop());
        };
    }, []);
}
