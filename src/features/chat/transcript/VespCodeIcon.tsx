import { useId } from "react";

/**
 * The rail icon for VespCode's own MCP tools: the app mark's hexagon and its
 * V (`src-tauri/icons/icon.svg`) without the tile, in `currentColor` with the
 * V cut out, the viewBox cropped to the glyph with a little padding to sit
 * with phosphor.
 */
export function VespCodeIcon({ className }: { className?: string }) {
    // useId's ids carry characters `url(#…)` may not take.
    const mask = `vespcode-mark-${useId().replace(/[^\w-]/g, "")}`;
    return (
        <svg viewBox="56 56 400 400" aria-hidden className={className}>
            <mask id={mask} maskUnits="userSpaceOnUse" x="56" y="56" width="400" height="400">
                <rect x="56" y="56" width="400" height="400" fill="white" />
                <polyline
                    points="178,208 256,318 334,208"
                    fill="none"
                    stroke="black"
                    strokeWidth="50"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </mask>
            <polygon
                points="256,84 404.96,170 404.96,342 256,428 107.04,342 107.04,170"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="30"
                strokeLinejoin="round"
                mask={`url(#${mask})`}
            />
        </svg>
    );
}
