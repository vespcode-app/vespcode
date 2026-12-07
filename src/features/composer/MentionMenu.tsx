import { holdLoading } from "@/lib/devLoading";
import { FileIcon, Skeleton } from "@/ui";
import type { MentionMenuState } from "./mentions";
import { SuggestionMenu, SuggestionRow } from "./SuggestionMenu";

/** The `@` menu above the composer: the matching files and folders, each with its parent folder. */
export function MentionMenu({ menu }: { menu: MentionMenuState }) {
    const { highlighted, setHighlighted, pick } = menu;
    const loading = holdLoading("mentions") || menu.loading;
    const matches = loading ? [] : menu.matches;
    return (
        <SuggestionMenu label="Files" highlighted={highlighted}>
            {loading ? (
                // The rows to come: an icon, a name and its folder each.
                <Skeleton.Group label="Listing files">
                    {[72, 104, 58, 88].map((width) => (
                        <div key={width} className="flex h-7 items-center gap-2 px-2">
                            <Skeleton className="size-3.5 rounded-sm" />
                            <Skeleton className="h-3 rounded-sm" style={{ width }} />
                            <Skeleton className="h-2.5 rounded-sm" style={{ width: 160 - width }} />
                        </div>
                    ))}
                </Skeleton.Group>
            ) : (
                matches.length === 0 && (
                    <div className="flex h-7 items-center px-2 text-[13px] text-muted">No matching files</div>
                )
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
                        <span className="max-w-[70%] shrink-0 truncate text-text">
                            {name}
                            {entry.dir && "/"}
                        </span>
                        {parent && <span className="min-w-0 truncate font-mono text-[11px] text-muted">{parent}</span>}
                    </SuggestionRow>
                );
            })}
        </SuggestionMenu>
    );
}
