import type { ProviderStatus } from "@/proto";
import { cliProviderApi } from "@/features/providers/cliApi";

/** The stand-in for `bun run dev`: installed, signed in, a little used. */
const DEV_STATUS: ProviderStatus = {
    installed: true,
    path: "C:\\Users\\dev\\.local\\bin\\claude.exe",
    version: "2.1.332",
    account: { loggedIn: true, method: "claude.ai", email: "dev@example.com", plan: "max" }
};

/**
 * Claude Code as a provider: the one way the UI reaches its CLI outside
 * chats. The CLI opens the browser; the fallback page shows a code to paste.
 */
export const claudeApi = cliProviderApi(
    "claude",
    {
        status: DEV_STATUS,
        signInUrl: "https://claude.ai/oauth/authorize",
        latest: "2.1.340",
        usage: [
            { label: "Session", used: 0.42, resetsAt: new Date(Date.now() + 2 * 3_600_000).toISOString() },
            { label: "Week", used: 0.18, resetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString() },
            { label: "Week · Fable", used: 0.07, resetsAt: new Date(Date.now() + 4 * 86_400_000).toISOString() }
        ],
        update: () =>
            new Promise((resolve) =>
                setTimeout(() => {
                    DEV_STATUS.version = "2.1.340";
                    resolve();
                }, 1800)
            )
    },
    { pastesCode: true }
);
