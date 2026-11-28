import { FileIcon } from "@/ui";
import type { MentionMenuState } from "./mentions";
import { SuggestionMenu, SuggestionRow } from "./SuggestionMenu";

/** The `@` menu above the composer: the matching files and folders, each with its parent folder. */
export function MentionMenu({ menu }: { menu: MentionMenuState }) {
    const { matches, highlighted, setHighlighted, pick } = menu;
    return (
        <SuggestionMenu label="Files" highlighted={highlighted}>
            {matches.length === 0 && (
                <div className="px-2.5 py-1.5 text-xs text-muted">
                    {menu.loading ? "Listing files…" : "No matching files"}
                </div>
            )}
            {matches.map((entry, index) => {
                const slash = entry.path.lastIndexOf("/");
                const name = entry.path.slice(slash + 1);
                const parent = slash === -1 ? "" : entry.path.slice(0, slash);
                return (
                    <SuggestionRow
                        key={entry.path}
                        index={index}
                        highlighted={index === highlighted}
                        onHighlight={setHighlighted}
                        onPick={() => pick(entry)}
                        className="min-w-0"
                    >
                        <FileIcon name={name} folder={entry.dir} className="size-3.5" />
                        <span className="max-w-[70%] shrink-0 truncate font-medium text-text">
                            {name}
                            {entry.dir && "/"}
                        </span>
                        {parent && <span className="min-w-0 truncate text-[11px] text-muted/75">{parent}</span>}
                    </SuggestionRow>
                );
            })}
        </SuggestionMenu>
    );
}
