import type { ToolPart } from "../fold";
import { isOwnServer } from "./tools";

/** VespCode's own tools that show something in the chat, by name. */
const SHOWING = new Set(["show_image", "show_svg", "render_html"]);

/** Codex's image generation: its result is the image's path. */
export function isGeneratedImage(part: ToolPart): boolean {
    return part.call.kind === "unknown" && part.call.name === "Generate image";
}

/** Whether `part` is a call that shows something where it is: VespCode's own, or an image generated. */
export function isShowing(part: ToolPart): boolean {
    if (isGeneratedImage(part)) return true;
    return part.call.kind === "mcp" && isOwnServer(part.call.server) && SHOWING.has(part.call.tool);
}
