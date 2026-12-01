import { backend } from "./backend";

/** Opens a file in the system's default app for it. */
export function openFile(path: string): Promise<void> {
    return backend("file_open", { path });
}

/** An absolute path as a `file:` URL: on a Windows drive or share, or from the root. */
export function fileUrl(path: string): string {
    const encoded = path
        .replace(/\\/g, "/")
        .split("/")
        .map((segment) => (/^[a-z]:$/i.test(segment) ? segment : encodeURIComponent(segment)))
        .join("/");
    if (encoded.startsWith("//")) return `file:${encoded}`;
    return encoded.startsWith("/") ? `file://${encoded}` : `file:///${encoded}`;
}
