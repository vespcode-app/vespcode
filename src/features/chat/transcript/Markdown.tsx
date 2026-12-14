import { use, type ComponentProps, type MouseEvent } from "react";
import type { Element as HastElement, Root, RootContent } from "hast";
import { defaultRehypePlugins, Streamdown, type ExtraProps } from "streamdown";
import type { Pluggable, Plugin } from "unified";
import { cn } from "@/lib/cn";
import { openLink } from "@/features/browser/open";
import { CodeBlock } from "./CodeBlock";
import { renderCodexDirectives } from "./codexDirectives";
import { ChatCwd, KnownFiles } from "./context";
import { FileLink } from "./FileLink";
import { codeFileTarget, parseFileRef, resolveFileRef } from "./filePaths";
import { WebLink } from "./WebLink";

/** The href a file link carries past `rehype-harden`, which blocks relative and `file:` ones. */
const FILE_HREF = "#vespcode-file:";

/** Moves file links' targets into a fragment harden lets through (`fileHref` reads it back). */
function markFileLinks() {
    const walk = (node: Root | RootContent) => {
        if (node.type !== "root" && node.type !== "element") return;
        if (node.type === "element") markLink(node);
        node.children.forEach(walk);
    };
    return walk;
}

function markLink(node: HastElement) {
    const href = node.properties.href;
    if (node.tagName !== "a" || typeof href !== "string" || !parseFileRef(href)) return;
    node.properties.href = FILE_HREF + encodeURIComponent(href);
}

const [sanitize, schema] = defaultRehypePlugins.sanitize as [
    Plugin,
    { protocols?: Record<string, string[]> }
];

/** Drive letters, so `C:\…` hrefs survive sanitizing as paths rather than schemes. */
const DRIVES = Array.from("abcdefghijklmnopqrstuvwxyz").flatMap((c) => [c, c.toUpperCase()]);

/**
 * Streamdown's own rehype chain, with `file:` and drive-letter hrefs let
 * through sanitizing and file links marked before hardening.
 */
const REHYPE_FILE_LINKS: Pluggable[] = [
    defaultRehypePlugins.raw!,
    [
        sanitize,
        {
            ...schema,
            protocols: {
                ...schema.protocols,
                href: [...(schema.protocols?.href ?? []), "file", ...DRIVES]
            }
        }
    ],
    markFileLinks,
    defaultRehypePlugins.harden!
];

const fileHref = (href: string | null) =>
    href?.startsWith(FILE_HREF) ? decodeURIComponent(href.slice(FILE_HREF.length)) : null;

/**
 * A link would navigate the webview itself away: it opens in a browser tab
 * or the system browser instead (`openLink`).
 */
function openLinksExternally(event: MouseEvent) {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!anchor) return;
    event.preventDefault();
    openLink(anchor.href);
}

/** Props without the hast `node` Streamdown passes, which the DOM mustn't get. */
function withoutNode<T extends ExtraProps>(props: T): Omit<T, "node"> {
    const copy = { ...props };
    delete copy.node;
    return copy;
}

const INLINE_CODE = "rounded-sm bg-raised px-[5px] py-px font-mono text-[12.5px]";

/** An inline code span; one naming a file (`src/a.ts:12`) is a `FileLink` instead. */
function InlineCode({ className, children, ...rest }: ComponentProps<"code"> & ExtraProps) {
    const props = withoutNode(rest);
    const folder = use(ChatCwd);
    const known = use(KnownFiles);
    const text = typeof children === "string" ? children : null;
    const target = text ? codeFileTarget(text, folder, known) : null;
    if (target) return <FileLink target={target} />;
    return (
        <code {...props} className={cn(INLINE_CODE, className)} data-streamdown="inline-code">
            {children}
        </code>
    );
}

/** A link: one to a file (marked by `markFileLinks`) is a `FileLink` with its label, any other a `WebLink`. */
function Link({ href, children, ...rest }: ComponentProps<"a"> & ExtraProps) {
    const props = withoutNode(rest);
    const folder = use(ChatCwd);
    const file = fileHref(href ?? null);
    if (file !== null) {
        const ref = parseFileRef(file);
        const target = ref && resolveFileRef(folder, ref);
        return target ? <FileLink target={target}>{children}</FileLink> : <span>{children}</span>;
    }
    if (!href) return <span>{children}</span>;
    return (
        <WebLink {...props} href={href}>
            {children}
        </WebLink>
    );
}

/** A table, scrolling sideways in its own box when it's too wide. */
function Table({ children }: ComponentProps<"table"> & ExtraProps) {
    return (
        <div data-sd-caret-hidden className="table-scroll">
            <table>{children}</table>
        </div>
    );
}

/** A table's parts are bare elements: the `.markdown` rules style them. */
const COMPONENTS = {
    inlineCode: InlineCode,
    a: Link,
    pre: CodeBlock,
    table: Table,
    thead: "thead",
    tbody: "tbody",
    tr: "tr",
    th: "th",
    td: "td"
} as const;

/**
 * Agent output as GFM markdown. Streamdown re-renders only the block still
 * growing and closes half-written syntax mid-stream, so a half-sent `**bold`
 * or code fence doesn't flash as raw text. Web links show the site's icon;
 * they and file paths — links, and code spans naming a file — open where the
 * `links` settings say. The look is the `.markdown`
 * rules in `src/index.css`.
 */
export function Markdown({
    children,
    streaming,
    className
}: {
    children: string;
    /** Still being written: a caret trails the text. */
    streaming?: boolean;
    className?: string;
}) {
    return (
        <div onClickCapture={openLinksExternally}>
            <Streamdown
                className={cn("markdown", className)}
                isAnimating={streaming}
                caret="block"
                // Links never navigate the webview (`openLinksExternally`).
                linkSafety={{ enabled: false }}
                rehypePlugins={REHYPE_FILE_LINKS}
                components={COMPONENTS}
            >
                {renderCodexDirectives(children)}
            </Streamdown>
        </div>
    );
}
