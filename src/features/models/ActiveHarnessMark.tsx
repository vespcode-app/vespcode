import { usePaneChat } from "@/features/chats/pane";
import { HarnessMark } from "./HarnessMark";

/** The pane's chat's harness mark (its subagents and background agents run there too). */
export function ActiveHarnessMark({ className }: { className?: string }) {
    return <HarnessMark harness={usePaneChat()?.config.harness} className={className} />;
}
