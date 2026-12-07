import { BookOpenIcon, TerminalIcon } from "@phosphor-icons/react";
import type { SlashCommand } from "@/proto";
import { SuggestionMenu, SuggestionRow } from "./SuggestionMenu";

/**
 * The commands a leading `/` matches, above the composer: ↑/↓ move, Enter
 * or Tab pick, Escape closes. Skills are marked as such.
 */
export function SlashMenu({
    commands,
    highlighted,
    onHighlight,
    onPick
}: {
    commands: SlashCommand[];
    highlighted: number;
    onHighlight: (index: number) => void;
    onPick: (command: SlashCommand) => void;
}) {
    return (
        <SuggestionMenu label="Commands" highlighted={highlighted}>
            {commands.map((command, index) => {
                const Icon = command.kind === "skill" ? BookOpenIcon : TerminalIcon;
                return (
                    <SuggestionRow
                        key={`${command.kind}:${command.name}`}
                        index={index}
                        highlighted={index === highlighted}
                        onHighlight={onHighlight}
                        onPick={() => onPick(command)}
                    >
                        <Icon className="size-3.5 shrink-0 text-muted" />
                        <span className="shrink-0 text-text">
                            {command.kind === "skill" ? "$" : "/"}
                            {command.name}
                        </span>
                        {command.inputHint && (
                            <span className="shrink-0 font-mono text-[11px] text-muted">{command.inputHint}</span>
                        )}
                        <span className="min-w-0 truncate text-xs text-muted">{command.description}</span>
                        {command.kind === "skill" && (
                            <span className="ml-auto shrink-0 pl-2 text-[11px] text-muted">Skill</span>
                        )}
                    </SuggestionRow>
                );
            })}
        </SuggestionMenu>
    );
}
