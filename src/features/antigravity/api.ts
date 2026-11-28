import { cliProviderApi } from "@/features/providers/cliApi";

/**
 * Antigravity as a provider (`src-tauri/src/antigravity.rs`). Sign-in is
 * Google's page, which ends on a code to paste. Under `bun run dev`:
 * installed, signed in with Google, a little used.
 */
export const antigravityApi = cliProviderApi(
    "antigravity",
    {
        status: {
            installed: true,
            path: "C:\\Users\\dev\\AppData\\Local\\agy\\bin\\agy.exe",
            version: "1.5.18",
            account: { loggedIn: true, method: "Google" }
        },
        signInUrl: "https://accounts.google.com/o/oauth2/auth",
        latest: "1.5.18",
        usage: [
            { label: "Week · Gemini", used: 0.04, resetsAt: new Date(Date.now() + 6 * 86_400_000).toISOString() },
            { label: "Week · Claude & GPT", used: 0 },
            { label: "5 hours · Claude & GPT", used: 0 }
        ]
    },
    { pastesCode: true }
);
