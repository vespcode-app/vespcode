import { FileIcon } from "@/ui";
import { LineCounts } from "./LineCounts";
import type { Changed } from "./patchFiles";

const LISTED = 8;

/** The first few of `files`, and how many more there are, for a dialog. */
export function FileList({ files }: { files: Changed[] }) {
    return (
        <ul className="mt-3 flex flex-col gap-1 text-xs">
            {files.slice(0, LISTED).map((f) => (
                <li key={f.diff.name} className="flex min-w-0 items-center gap-2">
                    <FileIcon name={f.diff.name} className="size-3.5" />
                    <span className="min-w-0 flex-1 truncate text-text">{f.diff.name}</span>
                    <LineCounts additions={f.additions} deletions={f.deletions} />
                </li>
            ))}
            {files.length > LISTED && <li className="text-muted">and {files.length - LISTED} more</li>}
        </ul>
    );
}
