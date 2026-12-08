import type { ITerminalOptions } from "@xterm/xterm";

/**
 * Terminals' code (xterm) loads with the first terminal, not at start-up.
 * Until then there are none, so what acts on them does nothing. Nothing
 * outside the terminal's own chunk imports `./sessions` but through here.
 */

type Sessions = typeof import("./sessions");

let sessions: Sessions | undefined;
let loading: Promise<Sessions> | undefined;
/** The latest `configureTerminals`, for the module once it loads. */
let config: [ITerminalOptions, boolean] | undefined;

/** The terminals' sessions, loading them the first time. */
export function loadSessions(): Promise<Sessions> {
    loading ??= import("./sessions").then(
        (module) => {
            sessions = module;
            if (config) module.configureTerminals(...config);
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

/** The terminals' sessions if they've loaded; there are none otherwise. */
export const loadedSessions = () => sessions;

/** Applies `options` (and WebGL on or off) to every terminal, and to those made later. */
export function configureTerminals(options: ITerminalOptions, gpu: boolean) {
    config = [options, gpu];
    sessions?.configureTerminals(options, gpu);
}

/** The terminal tab's view, with the sessions loaded first. */
export const loadTerminalView = () => loadSessions().then(() => import("./TerminalView"));
