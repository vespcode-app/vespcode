/**
 * The in-memory backend `bun run dev` talks to (`dev.ts`), loaded on first
 * use and only in dev builds: `import.meta.env.DEV` is a literal false in a
 * release build, so the import, and the stand-in with it, is left out.
 */

type Dev = (typeof import("./dev"))["dev"];

let loading: Promise<Dev> | undefined;

/** Runs `fn` on the dev stand-in; rejects outside dev builds. */
export function withDev<T>(fn: (dev: Dev) => T | Promise<T>): Promise<T> {
    if (!import.meta.env.DEV) return Promise.reject(new Error("The dev stand-in is only in dev builds."));
    loading ??= import("./dev").then((m) => m.dev);
    return loading.then(fn);
}
