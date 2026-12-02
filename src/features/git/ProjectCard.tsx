import { useState } from "react";
import { CheckIcon, FolderOpenIcon, PlusIcon } from "@phosphor-icons/react";
import { open as openFolderDialog } from "@tauri-apps/plugin-dialog";
import { ProjectIcon, projects, useProjectNames, useProjects } from "@/features/projects";
import { cn } from "@/lib/cn";
import { isTauri } from "@/lib/platform";
import { Tooltip } from "@/ui";
import { cardListClassName, cardRowDetailClassName, rowMetaClassName } from "@/ui/chip";
import { CardSearch } from "./CardSearch";
import { useRows } from "./useRows";

/** An absolute path: a drive, a root, a share or the home folder. */
const isPath = (text: string) => text.length > 1 && /^([a-zA-Z]:[\\/]|[\\/~])/.test(text);

/** The folder `path` sits in; its own name is already on the row. */
const parentOf = (path: string) => path.replace(/[/\\]+$/, "").replace(/[/\\][^/\\]*$/, "");

/** The first row while the search is a path that isn't listed. */
const USE = "\u0000use";

/**
 * The projects under a search, by name or path. Their menu is in the sidebar.
 * A folder picked is added to the projects unless `remember` is off.
 */
export function ProjectCard({
    folder,
    onFolderChange,
    onClose,
    remember = true
}: {
    folder: string | null;
    onFolderChange: (path: string | null) => void;
    onClose: () => void;
    remember?: boolean;
}) {
    const known = useProjects();
    const nameOf = useProjectNames();
    const [query, setQuery] = useState("");
    const typed = query.trim();
    const q = typed.toLowerCase();
    const folders = folder && !known.includes(folder) ? [...known, folder] : known;
    const usable = isPath(typed) && !folders.includes(typed);
    const keys = [
        ...(usable ? [USE] : []),
        ...folders.filter((path) => `${path} ${nameOf(path)}`.toLowerCase().includes(q))
    ];
    const rows = useRows(keys, folder, q.length > 0);

    const pick = (key: string) => {
        const path = key === USE ? typed : key;
        if (remember) projects.add(path);
        onFolderChange(path);
        onClose();
    };

    const browse = async () => {
        onClose();
        const chosen = await openFolderDialog({
            directory: true,
            defaultPath: folder ?? undefined,
            title: "Choose a folder"
        });
        if (typeof chosen === "string") {
            if (remember) projects.add(chosen);
            onFolderChange(chosen);
        }
    };

    return (
        <>
            <CardSearch
                value={query}
                onChange={(next) => {
                    setQuery(next);
                    rows.reset();
                }}
                onKeyDown={(event) => void rows.onKeyDown(event, pick)}
                placeholder="Search or paste a path"
                controls={rows.listId}
                activeId={rows.activeId}
            >
                <Tooltip content="Open folder…" side="top">
                    <button
                        type="button"
                        aria-label="Open folder"
                        // No native dialog in a browser-only run.
                        disabled={!isTauri}
                        onClick={() => void browse()}
                        className={cn(
                            "-mr-2 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted/75 outline-none",
                            "transition-colors duration-100 hover:bg-hover hover:text-text focus-visible:bg-hover",
                            "disabled:pointer-events-none disabled:opacity-50"
                        )}
                    >
                        <FolderOpenIcon className="size-3.5" />
                    </button>
                </Tooltip>
            </CardSearch>

            {!keys.length && (
                <p className="px-2.5 py-3 text-center text-xs text-muted/75">
                    {folders.length ? "No projects match." : "No projects yet."}
                </p>
            )}

            <div id={rows.listId} role="listbox" aria-label="Projects" className={cardListClassName}>
                {keys.map((path) =>
                    path === USE ? (
                        <div key={USE} {...rows.row(USE, false, () => pick(USE))}>
                            <PlusIcon className="size-3.5 shrink-0 text-muted" />
                            <span className="min-w-0 flex-1 truncate">Use {typed}</span>
                        </div>
                    ) : (
                        <div key={path} {...rows.row(path, path === folder, () => pick(path))}>
                            <ProjectIcon path={path} selected={path === folder} />
                            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                                <span className="max-w-full shrink-0 truncate font-medium">{nameOf(path)}</span>
                                {/* Where it lives, for the row under the pointer or the arrow keys. */}
                                <span className={cardRowDetailClassName}>{parentOf(path)}</span>
                            </span>
                            <span className={rowMetaClassName}>
                                {path === folder && <CheckIcon className="size-3" weight="bold" />}
                            </span>
                        </div>
                    )
                )}
            </div>
        </>
    );
}
