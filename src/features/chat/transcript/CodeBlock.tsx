import { Suspense, use, useDeferredValue } from "react";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import type { ElementContent } from "hast";
import type { ExtraProps } from "streamdown";
import { useCopy } from "@/lib/clipboard";
import { IconButton } from "@/ui";
import { highlight, parserFor } from "./highlight";

/** The text under `nodes`. */
function textOf(nodes: ElementContent[]): string {
    return nodes
        .map((node) => (node.type === "text" ? node.value : node.type === "element" ? textOf(node.children) : ""))
        .join("");
}

/** The language a fence names, from the `language-*` class on its `<code>`. */
function languageIn(nodes: ElementContent[]): string | null {
    for (const node of nodes) {
        if (node.type !== "element" || node.tagName !== "code") continue;
        const classes = node.properties.className;
        const named = Array.isArray(classes) && classes.find((c) => String(c).startsWith("language-"));
        if (named) return String(named).slice("language-".length).toLowerCase();
    }
    return null;
}

function Highlighted({ code, language }: { code: string; language: string }) {
    const parser = use(parserFor(language));
    if (!parser) return code;
    return highlight(code, parser).map(({ text, style }, index) =>
        style ? (
            <span key={index} style={style}>
                {text}
            </span>
        ) : (
            text
        )
    );
}

/** Highlights behind the text: plain at first, and what's still streaming in is plain until it catches up. */
function Code({ code, language }: { code: string; language: string }) {
    const deferred = useDeferredValue(code, "");
    const done = code.startsWith(deferred) ? deferred : "";
    return (
        <>
            {done && (
                <Suspense fallback={done}>
                    <Highlighted code={done} language={language} />
                </Suspense>
            )}
            {code.slice(done.length)}
        </>
    );
}

/**
 * A fenced block (markdown's `pre`): one frame, a header with the fence's
 * language and a copy button over the code. The frame's look is the
 * `.markdown .code-block` rules in `src/index.css`.
 */
export function CodeBlock({ node }: ExtraProps) {
    const [copied, copy] = useCopy();
    const nodes = node?.children ?? [];
    const code = textOf(nodes).replace(/\n$/, "");
    const language = languageIn(nodes);
    return (
        // `data-sd-caret-hidden`: Streamdown's caret would take a line of its own under the frame.
        <div data-sd-caret-hidden className="code-block">
            <div className="flex h-7.5 items-center gap-2 border-b border-border/80 pr-1 pl-3 text-xs text-muted select-none">
                <span className="min-w-0 flex-1 truncate font-mono">{language ?? "text"}</span>
                <IconButton
                    label="Copy code"
                    tooltip={copied ? "Copied" : "Copy"}
                    side="top"
                    onClick={() => copy(code)}
                >
                    {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                </IconButton>
            </div>
            <pre>
                <code>{language ? <Code code={code} language={language} /> : code}</code>
            </pre>
        </div>
    );
}
