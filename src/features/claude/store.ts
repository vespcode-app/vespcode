import { makeProvider } from "@/features/providers/makeProvider";
import { claudeApi } from "./api";

/** Claude Code as a provider: its status, login, updates and plan usage. */
export const claude = makeProvider("Claude Code", claudeApi);
