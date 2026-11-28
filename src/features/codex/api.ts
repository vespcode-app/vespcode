import { cliProviderApi } from "@/features/providers/cliApi";

/**
 * Codex as a provider (`src-tauri/src/codex.rs`). Sign-in is ChatGPT's browser
 * flow; nothing to paste. Under `bun run dev`: installed, signed in with
 * ChatGPT, a little used.
 */
export const codexApi = cliProviderApi("codex", {
    status: {
        installed: true,
        path: "C:\\Users\\dev\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe",
        version: "0.167.1",
        account: { loggedIn: true, method: "ChatGPT", email: "dev@example.com", plan: "plus" }
    },
    signInUrl: "https://auth.openai.com/oauth/authorize",
    latest: "0.167.1",
    usage: [
        { label: "5 hours", used: 0.22, resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString() },
        { label: "Week", used: 0.09, resetsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() }
    ]
});
