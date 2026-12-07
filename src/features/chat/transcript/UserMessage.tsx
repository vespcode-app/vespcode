import { useRef, useState, type ReactNode } from "react";
import { ArrowUUpLeftIcon, CaretDownIcon } from "@phosphor-icons/react";
import type { Message } from "@/proto";
import { AttachmentChip, isImage, useImageViewer } from "@/features/chats";
import { findTags, TagChip, tagPieces } from "@/features/composer";
import { cn } from "@/lib/cn";
import { useResizeObserver } from "@/lib/useResizeObserver";
import { CopyButton, ReplyAction } from "./ReplyAction";
import { messageText } from "./text";

/** Height (px) past which a prompt is collapsed: five lines at 22px. */
const COLLAPSED_HEIGHT = 110;

/** Clips tall content to `COLLAPSED_HEIGHT` with a fade, plus a Show more / less toggle. */
function Collapsible({ children }: { children: ReactNode }) {
    const contentRef = useRef<HTMLDivElement>(null);
    const [overflows, setOverflows] = useState(false);
    const [expanded, setExpanded] = useState(false);

    // Some slack so a prompt one line over the limit isn't clipped.
    useResizeObserver(contentRef, (el) => setOverflows(el.scrollHeight > COLLAPSED_HEIGHT + 22));

    const collapsed = overflows && !expanded;
    return (
        <>
            <div
                className="overflow-hidden"
                style={
                    collapsed
                        ? {
                              maxHeight: COLLAPSED_HEIGHT,
                              maskImage: "linear-gradient(to bottom, black 60%, transparent)"
                          }
                        : undefined
                }
            >
                <div ref={contentRef}>{children}</div>
            </div>
            {overflows && (
                <button
                    type="button"
                    onClick={() => setExpanded((e) => !e)}
                    className="mt-1 -ml-1.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted outline-none transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text"
                >
                    <CaretDownIcon className={cn("size-3", expanded && "rotate-180")} />
                    {expanded ? "Show less" : "Show more"}
                </button>
            )}
        </>
    );
}

/**
 * What the user sent, as a block across the thread, the files sent along
 * under its text; a long prompt is collapsed to five lines until expanded.
 * Copy shows over its corner on hover. Given `onRestore`, it also offers to put the
 * files back to how it found them (not while `restoreBlocked`).
 */
export function UserMessage({
    message,
    onRestore,
    restoreBlocked = false
}: {
    message: Message;
    onRestore?: () => void;
    /** The agent is working: its edits would land on files half put back. */
    restoreBlocked?: boolean;
}) {
    const text = messageText(message);
    const attachments = message.attachments ?? [];
    const viewer = useImageViewer(attachments);
    if (!text.trim() && attachments.length === 0) return null;
    return (
        <div className="group/user relative flex flex-col">
            <div className="rounded-lg bg-raised px-3.5 py-2.5 text-sm leading-[22px] text-text compact:py-2 compact:leading-5">
                {text.trim() && (
                    <div className="wrap-anywhere whitespace-pre-wrap">
                        <Collapsible>
                            {tagPieces(text, findTags(text)).map((piece, i) =>
                                "tag" in piece ? <TagChip key={i} tag={piece.tag} /> : piece.text
                            )}
                        </Collapsible>
                    </div>
                )}
                {attachments.length > 0 && (
                    <div className={cn("flex flex-wrap gap-1.5", text.trim() && "mt-2")}>
                        {attachments.map((attachment) => (
                            <AttachmentChip
                                key={attachment.path}
                                attachment={attachment}
                                onOpen={isImage(attachment) ? () => viewer.open(attachment) : undefined}
                            />
                        ))}
                    </div>
                )}
            </div>
            {viewer.viewer}
            {(text.trim() || onRestore) && (
                // Over the first line's end, on the block's own colour, so the thread keeps its rhythm.
                <div className="absolute top-2 right-2 flex items-center gap-0.5 rounded-md bg-raised pl-1 opacity-0 transition-opacity duration-150 group-hover/user:opacity-100 has-focus-visible:opacity-100 compact:top-1.5">

                    {onRestore && (
                        <ReplyAction
                            tooltip={
                                restoreBlocked
                                    ? "Restore files once the agent finishes"
                                    : "Restore files to before this prompt"
                            }
                            aria-label="Restore files to before this prompt"
                            // Not `disabled`: the tooltip says why.
                            aria-disabled={restoreBlocked}
                            onClick={restoreBlocked ? undefined : onRestore}
                            className={cn("size-6", restoreBlocked && "opacity-50")}
                        >
                            <ArrowUUpLeftIcon className="size-3.5" />
                        </ReplyAction>
                    )}
                    {text.trim() && <CopyButton text={text} />}
                </div>
            )}
        </div>
    );
}
