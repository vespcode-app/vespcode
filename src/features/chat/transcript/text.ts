import type { Message } from "@/proto";

/** What a message says: its text parts, a blank line apart. */
export function messageText(message: Message): string {
    return message.parts.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n");
}
