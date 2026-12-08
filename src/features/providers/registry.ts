import type { HarnessId } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { claude } from "@/features/claude/store";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import type { Provider } from "./makeProvider";

/** Each harness's CLI as a provider. */
export const PROVIDERS: Record<HarnessId, Provider> = { claude, codex, antigravity, grok };

/** Where a plan's usage comes from, said where there's none to show. */
export const USAGE_SIGNED_OUT_HINTS: Record<HarnessId, string> = {
    claude: "Shown for a Claude subscription login",
    codex: "Shown for a ChatGPT login",
    antigravity: "Shown for a Google account login",
    grok: "Shown for a Grok subscription login"
};
