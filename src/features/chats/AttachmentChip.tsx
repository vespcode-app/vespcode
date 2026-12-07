import { XIcon } from "@phosphor-icons/react";
import type { Attachment } from "@/proto";
import { cn } from "@/lib/cn";
import { FileIcon, Tooltip } from "@/ui";
import { formatBytes, isImage, useAttachmentUrl } from "./attachments";

/**
 * A file sent (or about to be sent) with a prompt: an image as a thumbnail,
 * anything else as a bordered chip with its icon, name and size. `onRemove`
 * adds a remove button; `onOpen` makes an image clickable (to open it in the
 * viewer).
 */
export function AttachmentChip({
    attachment,
    onRemove,
    onOpen,
    className
}: {
    attachment: Attachment;
    onRemove?: () => void;
    onOpen?: () => void;
    className?: string;
}) {
    const url = useAttachmentUrl(attachment);
    const image = isImage(attachment);
    const remove = onRemove && (
        <button
            type="button"
            aria-label={`Remove ${attachment.name}`}
            onClick={onRemove}
            className={
                image
                    ? cn(
                          "absolute top-1 right-1 inline-flex size-4 items-center justify-center rounded-sm",
                          "bg-black/70 text-white opacity-0 transition-opacity duration-150 group-hover/chip:opacity-100 focus-visible:opacity-100"
                      )
                    : cn(
                          "-mr-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted outline-none",
                          "transition-colors duration-150 hover:bg-hover hover:text-text focus-visible:bg-hover focus-visible:text-text"
                      )
            }
        >
            <XIcon className={image ? "size-2.5" : "size-3"} weight={image ? "bold" : "regular"} />
        </button>
    );
    return (
        <Tooltip>
            <Tooltip.Trigger
                render={
                    <div
                        className={cn(
                            "group/chip relative flex shrink-0 items-center overflow-hidden border border-border bg-bg",
                            image ? "size-14 rounded-md" : "h-6 max-w-56 gap-1.5 rounded-md px-1.5 text-xs text-muted",
                            className
                        )}
                    >
                        {image ? (
                            url ? (
                                onOpen ? (
                                    <button
                                        type="button"
                                        aria-label={`View ${attachment.name}`}
                                        onClick={onOpen}
                                        className="size-full cursor-zoom-in transition-opacity duration-150 hover:opacity-85"
                                    >
                                        <img src={url} alt={attachment.name} className="size-full object-cover" />
                                    </button>
                                ) : (
                                    <img src={url} alt={attachment.name} className="size-full object-cover" />
                                )
                            ) : (
                                <div className="size-full animate-pulse bg-hover" />
                            )
                        ) : (
                            <>
                                <FileIcon name={attachment.name} className="size-3.5 shrink-0" />
                                <span className="min-w-0 truncate">{attachment.name}</span>
                                <span className="shrink-0 text-[11px] tabular-nums opacity-70">
                                    {formatBytes(attachment.size)}
                                </span>
                            </>
                        )}
                        {remove}
                    </div>
                }
            />
            <Tooltip.Content side="top">{attachment.name}</Tooltip.Content>
        </Tooltip>
    );
}
