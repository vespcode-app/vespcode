import { cliProviderApi } from "@/features/providers/cliApi";

/**
 * Grok as a provider (`src-tauri/src/grok.rs`). Sign-in is the browser,
 * back to the CLI's own listener. Under `bun run dev`: installed, signed in
 * on SuperGrok, a little used.
 */
export const grokApi = cliProviderApi("grok", {
    status: {
        installed: true,
        path: "C:\\Users\\dev\\.grok\\bin\\grok.exe",
        version: "1.0.100",
        account: { loggedIn: true, method: "Grok", email: "dev@example.com", plan: "SuperGrok" }
    },
    signInUrl: "https://accounts.x.ai/sign-in",
    latest: "1.0.100",
    usage: [{ label: "Week", used: 0.01, resetsAt: new Date(Date.now() + 6 * 86_400_000).toISOString() }]
});
