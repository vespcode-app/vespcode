import type { ProviderStatus, SignInStarted, UsageWindow } from "@/proto";
import { backend } from "@/lib/backend";
import type { ProviderApi } from "./makeProvider";

/** What a provider answers under `bun run dev`, with no backend. */
type DevProvider = {
    status: ProviderStatus;
    /** The sign-in's fallback page. */
    signInUrl: string;
    /** The newest release. */
    latest: string;
    usage: UsageWindow[];
    /** Stands in for an update; resolves at once without it. */
    update?: () => Promise<void>;
};

/**
 * Dev builds can pose as a plan near its limit, to see the warnings:
 * `?usage=93` in the URL puts every provider's first window at 93%.
 */
function devUsage(windows: UsageWindow[]): UsageWindow[] {
    if (!import.meta.env.DEV || typeof window === "undefined") return windows;
    const percent = Number.parseFloat(new URLSearchParams(window.location.search).get("usage") ?? "");
    if (!Number.isFinite(percent)) return windows;
    return windows.map((w, i) => (i === 0 ? { ...w, used: Math.min(Math.max(percent / 100, 0), 1) } : w));
}

/**
 * A coding agent's CLI as a provider: the backend's `<prefix>_status`,
 * `<prefix>_sign_in_start` and the rest, `dev` standing in for them under
 * `bun run dev`. `pastesCode`: its sign-in page ends on a code to paste.
 */
export function cliProviderApi(prefix: string, dev: DevProvider, { pastesCode = false } = {}): ProviderApi {
    const command = (name: string) => `${prefix}_${name}`;
    return {
        status: () => backend<ProviderStatus>(command("status"), {}, () => dev.status),
        startSignIn: () => backend<SignInStarted>(command("sign_in_start"), {}, () => ({ url: dev.signInUrl })),
        waitSignIn: () => backend<void>(command("sign_in_wait"), {}, () => new Promise((r) => setTimeout(r, 1500))),
        submitCode: pastesCode
            ? (code: string) => backend<void>(command("sign_in_code"), { code }, () => undefined)
            : undefined,
        cancelSignIn: () => backend<void>(command("sign_in_cancel"), {}, () => undefined),
        signOut: () => backend<void>(command("sign_out"), {}, () => undefined),
        update: () => backend<void>(command("update"), {}, dev.update ?? (() => undefined)),
        install: () => backend<void>(command("install"), {}, () => undefined),
        latestVersion: () => backend<string>(command("latest_version"), {}, () => dev.latest),
        usage: () => backend<UsageWindow[] | null>(command("usage"), {}, () => devUsage(dev.usage))
    };
}
