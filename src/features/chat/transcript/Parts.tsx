import type { ReactNode } from "react";
import { InfoIcon, WarningCircleIcon } from "@phosphor-icons/react";
import type { MessagePart } from "@/proto";
import { useSettingsStore } from "@/features/settings";
import { InputRecord } from "./InputRecord";
import { Markdown } from "./Markdown";
import { CompactionDivider, WakeDivider } from "./Dividers";
import { Shown } from "./Shown";
import { SubagentStack } from "./Subagent";
import { ToolGroup } from "./ToolGroup";
import { reuseBlocks, toBlocks, type Block } from "./blocks";

/** An error in a turn: a line in the danger colour, as a step's line is laid out. */
function ErrorLine({ message }: { message: string }) {
    return (
        <div className="flex min-h-6.5 max-w-full items-start gap-2.5 py-[3px] text-[13px] leading-5 text-danger compact:min-h-5.5 compact:py-px">
            <WarningCircleIcon className="mt-[3px] size-3.5 shrink-0" />
            <span className="min-w-0 break-words whitespace-pre-wrap">{message}</span>
        </div>
    );
}

/** Something said in passing (a retry, a server that didn't start): an error's line, muted. */
function NoticeLine({ message }: { message: string }) {
    return (
        <div className="flex min-h-6.5 max-w-full items-start gap-2.5 py-[3px] text-[13px] leading-5 text-muted compact:min-h-5.5 compact:py-px">
            <InfoIcon className="mt-[3px] size-3.5 shrink-0" />
            <span className="min-w-0 break-words whitespace-pre-wrap">{message}</span>
        </div>
    );
}

/**
 * A turn's parts, in order: markdown, thoughts and tool calls a line each
 * (consecutive file edits on one line), what the agent asked, compactions,
 * subagents, and errors. Also a subagent's thread, under its row.
 */
export function TurnParts({ parts, streaming }: { parts: MessagePart[]; streaming: boolean }) {
    const lastText = parts.findLastIndex((p) => p.kind === "text");
    const show = useSettingsStore((s) => s.settings.chat.toolCalls);

    const render = (block: Block): ReactNode => {
        if (block.kind === "group") {
            return (
                // Keyed by where it starts, so its lines keep their fold state as it grows.
                <ToolGroup key={`g${block.first}`} items={block.items} streaming={streaming} />
            );
        }
        if (block.kind === "agents") {
            return <SubagentStack key={`a${block.first}`} parts={block.parts} streaming={streaming} />;
        }
        const { part, index } = block;
        switch (part.kind) {
            case "text":
                return (
                    <Markdown key={part.id} streaming={streaming && index === lastText}>
                        {part.text}
                    </Markdown>
                );
            case "error":
                return <ErrorLine key={part.id} message={part.message} />;
            case "notice":
                return <NoticeLine key={part.id} message={part.message} />;
            case "input":
                return <InputRecord key={part.id} part={part} />;
            case "compaction":
                return <CompactionDivider key={part.id} part={part} />;
            case "tool":
                return <Shown key={part.id} part={part} />;
            case "wake":
                return <WakeDivider key={part.id} part={part} />;
            default:
                return null;
        }
    };

    return <>{reuseBlocks(parts, toBlocks(parts, streaming, show)).map(render)}</>;
}
