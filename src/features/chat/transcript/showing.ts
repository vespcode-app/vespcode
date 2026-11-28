import type { ToolPart } from "../fold";
import { isOwnServer } from "./tools";

/** VespCode's own tools that show something in the chat, by name. */
const SHOWING = new Set(["show_image", "show_svg", "render_html"]);

/** Whether `part` is a call of VespCode's own that shows something where it is. */
export function isShowing(part: ToolPart): boolean {
    return part.call.kind === "mcp" && isOwnServer(part.call.server) && SHOWING.has(part.call.tool);
}
