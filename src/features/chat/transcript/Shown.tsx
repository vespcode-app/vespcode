import { ImageIcon, BrowserIcon } from "@phosphor-icons/react";
import type { Attachment } from "@/proto";
import { useImageViewer } from "@/features/chats";
import { useAttachmentUrl } from "@/features/chats/attachments";
import type { ToolPart } from "../fold";
import { isGeneratedImage } from "./showing";

type Result = { attachment?: Attachment; caption?: string; title?: string; height?: number };

function result(part: ToolPart): Result | undefined {
    if (!part.resolved || part.isError || !part.output) return undefined;
    // An image generation gives back the file's path, where Codex keeps it
    // (its type is read from the file: the backend serves only images there).
    if (isGeneratedImage(part)) {
        const path = part.output.trim();
        const name = path.split(/[\\/]/).pop() || "image.png";
        return { attachment: { path, name, mimeType: "image/png", size: 0 } };
    }
    try {
        return JSON.parse(part.output) as Result;
    } catch {
        return undefined;
    }
}

/**
 * What VespCode's display tools showed, where the agent called them: an
 * image or SVG (drawn as an `<img>`, so an SVG's scripts never run), or an
 * HTML page in a sandboxed frame whose scripts run with no access to the app.
 * Also an image the agent generated.
 */
export function Shown({ part }: { part: ToolPart }) {
    const shown = result(part);
    const html = part.call.kind === "mcp" && part.call.tool === "render_html";
    const generated = isGeneratedImage(part);
    if (!shown?.attachment) {
        const Icon = html ? BrowserIcon : ImageIcon;
        const verb = generated ? "generate" : "show";
        return (
            <div className="flex h-6.5 items-center gap-2.5 text-[13px] text-muted compact:h-5.5">
                <Icon className="size-4 shrink-0" />
                {part.isError ? (
                    <span className="text-danger">
                        Couldn&apos;t {verb} it{part.output ? `: ${part.output}` : ""}
                    </span>
                ) : (
                    <span className="shimmer">
                        {html ? "Rendering a page" : generated ? "Generating an image" : "Showing an image"}
                    </span>
                )}
            </div>
        );
    }
    return html ? (
        <Page attachment={shown.attachment} title={shown.title} height={shown.height ?? 420} />
    ) : (
        <Picture attachment={shown.attachment} caption={shown.caption} />
    );
}

function Picture({ attachment, caption }: { attachment: Attachment; caption?: string }) {
    const url = useAttachmentUrl(attachment);
    const viewer = useImageViewer([attachment]);
    return (
        <figure className="flex flex-col gap-1.5">
            {url ? (
                <button
                    type="button"
                    aria-label={`Open ${caption ?? attachment.name}`}
                    onClick={() => viewer.open(attachment)}
                    className="self-start cursor-zoom-in rounded-lg"
                >
                    <img src={url} alt={caption ?? attachment.name} className="max-h-[640px] max-w-full rounded-lg" />
                </button>
            ) : (
                <div className="h-40 w-64 animate-pulse rounded-lg bg-raised" />
            )}
            {caption && <figcaption className="text-xs text-muted">{caption}</figcaption>}
            {viewer.viewer}
        </figure>
    );
}

function Page({ attachment, title, height }: { attachment: Attachment; title?: string; height: number }) {
    const url = useAttachmentUrl({ ...attachment, mimeType: "text/html" });
    return (
        <figure className="flex flex-col gap-1.5">
            {title && <figcaption className="text-xs text-muted">{title}</figcaption>}
            {url ? (
                <iframe
                    title={title ?? "Page"}
                    src={url}
                    // Scripts run; same-origin, forms, popups and top navigation don't.
                    sandbox="allow-scripts"
                    style={{ height }}
                    className="w-full rounded-lg border border-border/80 bg-transparent"
                />
            ) : (
                <div style={{ height }} className="w-full animate-pulse rounded-lg bg-raised" />
            )}
        </figure>
    );
}
