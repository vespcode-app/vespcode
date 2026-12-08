/** A file's (or a patch's) added and removed lines, as `+3 −1`. */
export function LineCounts({ additions, deletions }: { additions: number; deletions: number }) {
    return (
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
            {additions > 0 && <span className="text-success">+{additions}</span>}
            {deletions > 0 && <span className="text-danger">−{deletions}</span>}
        </span>
    );
}
