import type { HarnessId } from "@/proto";
import { antigravity } from "@/features/antigravity/store";
import { claude } from "@/features/claude/store";
import { codex } from "@/features/codex/store";
import { grok } from "@/features/grok/store";
import type { Provider } from "./makeProvider";

/** Each harness's CLI as a provider. */
export const PROVIDERS: Record<HarnessId, Provider> = { claude, codex, antigravity, grok };
