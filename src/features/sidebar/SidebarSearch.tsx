import { FolderPlusIcon, MagnifyingGlassIcon, NotePencilIcon, XIcon } from "@phosphor-icons/react";
import { chats } from "@/features/chats";
import { pickProject } from "@/features/projects";
import { isTauri } from "@/lib/platform";
import { IconButton } from "@/ui";
import { useSidebarStore } from "./store";

/** The sidebar's head: a search over its chats, then New chat and Add project. */
export function SidebarSearch() {
    const query = useSidebarStore((s) => s.query);
    const setQuery = useSidebarStore((s) => s.setQuery);

    return (
        <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1">
            {/* A label, so clicking the field's padding focuses it too. On the
                chrome plane, so it takes the work plane's fill. */}
            <label className="flex h-7.5 min-w-0 flex-1 cursor-text items-center gap-2 rounded-md border border-border bg-bg px-2 transition-colors duration-150 focus-within:border-muted/60">
                <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted" />
                <input
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key !== "Escape") return;
                        setQuery("");
                        event.currentTarget.blur();
                    }}
                    placeholder="Search chats"
                    aria-label="Search chats"
                    spellCheck={false}
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
                />
                {query && (
                    <button
                        type="button"
                        onClick={() => setQuery("")}
                        aria-label="Clear search"
                        className="-mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted outline-none transition-colors duration-150 hover:text-text focus-visible:text-text"
                    >
                        <XIcon className="size-3" />
                    </button>
                )}
            </label>

            <IconButton
                label="New chat"
                shortcut="newTab"
                onClick={() => chats.startNew()}
                className="size-7 shrink-0"
            >
                <NotePencilIcon className="size-4" />
            </IconButton>
            <IconButton
                label="Add project"
                // No native dialog in a browser-only run.
                disabled={!isTauri}
                onClick={() => void pickProject()}
                className="size-7 shrink-0"
            >
                <FolderPlusIcon className="size-4" />
            </IconButton>
        </div>
    );
}
