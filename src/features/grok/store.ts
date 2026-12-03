import { makeProvider } from "@/features/providers/makeProvider";
import { grokApi } from "./api";

/** Grok as a provider: its status, login, updates and the plan's usage. */
export const grok = makeProvider("Grok", grokApi);
