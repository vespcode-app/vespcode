/**
 * The rail icon for VespCode's own MCP tools: the app mark's stripes
 * (`src-tauri/icons/icon.svg`) without its tile, in `currentColor`, the
 * viewBox cropped to the glyph with a little padding to sit with phosphor.
 */
export function VespCodeIcon({ className }: { className?: string }) {
    return (
        <svg
            viewBox="76 92 360 360"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="10"
            strokeLinejoin="round"
            aria-hidden
            className={className}
        >
            <polygon points="96,107 416,107 389.34,162 122.66,162" />
            <polygon points="137.21,192 374.79,192 348.13,247 163.88,247" />
            <polygon points="178.43,277 333.58,277 306.91,332 205.09,332" />
            <polygon points="219.64,362 292.36,362 256,437" />
        </svg>
    );
}
