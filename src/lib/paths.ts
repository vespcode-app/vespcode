/** The last segment of a path, either slash, ignoring a trailing one. */
export function baseName(path: string): string {
    const trimmed = path.replace(/[/\\]+$/, "");
    return trimmed.split(/[/\\]/).pop() || trimmed || path;
}

/** A `/`-separated relative path as its folder (with the trailing slash, `""` at the top) and name. */
export function splitPath(path: string): { folder: string; name: string } {
    const slash = path.lastIndexOf("/");
    return { folder: slash < 0 ? "" : path.slice(0, slash + 1), name: path.slice(slash + 1) };
}
