import type { PersistStorage, StorageValue } from "zustand/middleware";

/** Saves not yet written, by storage key, across every debounced store. */
const pending = new Map<string, unknown>();
let timer = 0;
/** When the oldest unwritten save came in. */
let since = 0;

/** Writes every pending save to localStorage now. */
export function flushPersisted() {
    window.clearTimeout(timer);
    timer = 0;
    for (const [name, value] of pending) {
        try {
            localStorage.setItem(name, JSON.stringify(value));
        } catch {
            // Full or unavailable: the state stays in memory, as it would have.
        }
    }
    pending.clear();
}

let listening = false;
function flushOnLeave() {
    if (listening) return;
    listening = true;
    window.addEventListener("pagehide", flushPersisted);
    window.addEventListener("beforeunload", flushPersisted);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flushPersisted();
    });
}

/**
 * localStorage for zustand's `persist`, for state that changes on every
 * keystroke: a save waits until changes pause for `ms` (or have kept
 * coming for `maxWait`), and only then is the latest state serialized
 * and written. Pending saves are written as the page goes away, and by
 * `flushPersisted` before the app restarts itself.
 */
export function debouncedStorage<S>(ms = 400, maxWait = 2000): PersistStorage<S> {
    flushOnLeave();
    return {
        getItem: (name) => {
            if (pending.has(name)) return pending.get(name) as StorageValue<S>;
            const raw = localStorage.getItem(name);
            return raw === null ? null : (JSON.parse(raw) as StorageValue<S>);
        },
        setItem: (name, value) => {
            const now = Date.now();
            if (pending.size === 0) since = now;
            pending.set(name, value);
            window.clearTimeout(timer);
            timer = window.setTimeout(flushPersisted, Math.max(0, Math.min(ms, since + maxWait - now)));
        },
        removeItem: (name) => {
            pending.delete(name);
            localStorage.removeItem(name);
        }
    };
}
