import { useTheme } from "./store";

/** Whether the theme in use is a light one. */
export function useLightTheme(): boolean {
    return useTheme().light === true;
}
