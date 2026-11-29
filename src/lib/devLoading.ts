/** What can be held as loading, by where it shows. */
export type LoadingArea =
    | "sidebar"
    | "chat"
    | "files"
    | "editor"
    | "changes"
    | "commit"
    | "history"
    | "usage"
    | "models"
    | "fonts"
    | "mentions";

/**
 * Dev builds can hold what loads on screen as still loading, to see its
 * skeleton: `?skeletons` in the URL for all of it, or just some areas
 * (`?skeletons=chat,history`), so the rest still gets you there. Or
 * `localStorage["vespcode.skeletons"] = "all"` (or the areas) then reload.
 * The data still comes; the views just don't show it.
 */
function devHeld(): ReadonlySet<string> | "all" | null {
    if (!import.meta.env.DEV || typeof window === "undefined") return null;
    let value = new URLSearchParams(window.location.search).get("skeletons");
    try {
        value ??= window.localStorage.getItem("vespcode.skeletons");
    } catch {
        // Storage blocked: no override.
    }
    if (value === null) return null;
    const areas = value.split(",").map((area) => area.trim()).filter(Boolean);
    return areas.length === 0 || areas.includes("all") ? "all" : new Set(areas);
}

const held = devHeld();

/** Whether `area` is held as loading (never outside dev builds). */
export const holdLoading = (area: LoadingArea): boolean => held === "all" || !!held?.has(area);
