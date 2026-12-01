import { openUrl } from "@tauri-apps/plugin-opener";
import { panelTabs } from "@/features/panel-tabs/store";
import { settings } from "@/features/settings/store";
import { errorMessage } from "@/lib/errors";
import { fileUrl } from "@/lib/files";
import { isTauri } from "@/lib/platform";
import { toast } from "@/ui";
import { browserApi } from "./api";
import { useBrowserStore } from "./store";

/**
 * Opens a browser tab in the tabs panel on what was typed (a URL, a host, a
 * search), or a blank one. Its panel tab follows from the backend's
 * announcement (`useBrowserRuntime`).
 */
export function openBrowser(url?: string) {
    browserApi.open(url).catch((error) => {
        toast.error({ title: "Couldn't open a browser tab", description: errorMessage(error) });
    });
}

/**
 * Shows the file at `path` (absolute) in a browser tab: the one already on
 * it, reloaded, else a new one.
 */
export function openFileInBrowser(path: string) {
    const url = fileUrl(path);
    const open = Object.values(useBrowserStore.getState().tabs).find((tab) => samePage(tab.url, url));
    if (!open) return openBrowser(url);
    panelTabs.select(open.id);
    browserApi.go(open.id, "reload").catch((error) => {
        toast.error({ title: "Couldn't reload the page", description: errorMessage(error) });
    });
}

/** Whether two URLs are the same page, however they're escaped and wherever in it they point. */
function samePage(a: string, b: string): boolean {
    const page = (href: string) => {
        const { protocol, host, pathname } = new URL(href);
        return decodeURIComponent(`${protocol}//${host}${pathname}`);
    };
    try {
        return page(a) === page(b);
    } catch {
        return false;
    }
}

/** Whether `href` is served from this machine: a dev server, most likely. */
function isLocalUrl(href: string): boolean {
    try {
        const url = new URL(href);
        if (!/^https?:$/.test(url.protocol)) return false;
        const host = url.hostname.replace(/^\[|\]$/g, "");
        return (
            host === "localhost" ||
            host.endsWith(".localhost") ||
            host === "0.0.0.0" ||
            host === "::1" ||
            /^127\.\d+\.\d+\.\d+$/.test(host)
        );
    } catch {
        return false;
    }
}

/** Opens `url` in the system's browser. */
export function openExternally(url: string) {
    if (isTauri) void openUrl(url);
    else window.open(url, "_blank", "noreferrer");
}

/**
 * Opens a link from a chat or a terminal where `links.web` says: by default a
 * local one (a dev server) in a browser tab here, where the agent can see it
 * too, and the rest in the system's browser. Only http(s) links go in a tab.
 */
export function openLink(href: string) {
    const where = settings.get().links.web;
    const tab = where === "browser-tab" ? isWebUrl(href) : where === "auto" && isLocalUrl(href);
    if (isTauri && tab) openBrowser(href);
    else openExternally(href);
}

function isWebUrl(href: string): boolean {
    try {
        return /^https?:$/.test(new URL(href).protocol);
    } catch {
        return false;
    }
}
