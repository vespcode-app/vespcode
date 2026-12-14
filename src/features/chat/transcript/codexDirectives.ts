/**
 * Codex writes a few directives into its replies, which a markdown renderer
 * shows as raw text:
 *
 * - `:codex-file-citation{path="/repo/src/app.ts" line_range_start="12"}`:
 *   a file it points at; becomes a file link (`[app.ts](<…#L12>)`).
 * - `:codex-followup[Run the tests]{prompt="…"}`: a suggested next step;
 *   its label stays.
 * - `::artifact-template{display_name="…" artifact_kind="…"}`, on a line
 *   of its own: a template it offers; becomes "Name (kind)".
 *
 * Code blocks and code spans are left as they are. A directive still being
 * streamed shows raw until it closes.
 */
export function renderCodexDirectives(markdown: string): string {
    if (!markdown.includes(":codex-") && !markdown.includes("::artifact-template")) return markdown;
    let fence: string | null = null;
    return markdown
        .split("\n")
        .map((line) => {
            const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
            if (fence) {
                if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
                return line;
            }
            if (marker) {
                fence = marker;
                return line;
            }
            return outsideCodeSpans(line, renderLine);
        })
        .join("\n");
}

/** `line` with `render` applied to what isn't inside a code span. */
function outsideCodeSpans(line: string, render: (text: string) => string): string {
    return line
        .split(/(`+[^`]*`+)/)
        .map((piece, i) => (i % 2 === 1 ? piece : render(piece)))
        .join("");
}

const TEXT_DIRECTIVE = /:(codex-file-citation|codex-followup)(?:\[([^\]\n]*)\])?\{([^}\n]*)\}/g;
const ARTIFACT_TEMPLATE = /^(\s*)::artifact-template\{([^}\n]*)\}\s*$/;

function renderLine(text: string): string {
    const template = ARTIFACT_TEMPLATE.exec(text);
    if (template) {
        const attrs = attributes(template[2]!);
        const name = attrs.display_name ?? attrs.skill_name;
        if (!name) return text;
        const kind = attrs.artifact_kind?.replace(/[_-]+/g, " ");
        return `${template[1]}${escapeLabel(kind ? `${name} (${kind})` : name)}`;
    }
    return text.replace(TEXT_DIRECTIVE, (whole, name: string, label: string | undefined, raw: string) => {
        const attrs = attributes(raw);
        if (name === "codex-followup") return label?.trim() && attrs.prompt?.trim() ? label : whole;
        return citation(attrs) ?? whole;
    });
}

/** A file citation as a markdown link to the file (and line). */
function citation(attrs: Record<string, string>): string | null {
    const path = attrs.path?.trim();
    if (!path) return null;
    const line = Number(attrs.line_range_start);
    const slashed = path.replace(/\\/g, "/");
    const name = slashed.replace(/\/+$/, "").split("/").pop() || slashed;
    const href = (Number.isSafeInteger(line) && line > 0 ? `${slashed}#L${line}` : slashed)
        .replace(/</g, "%3C")
        .replace(/>/g, "%3E");
    return `[${escapeLabel(name)}](<${href}>)`;
}

function escapeLabel(text: string): string {
    return text.replace(/[\\[\]*_`~<>|]/g, "\\$&");
}

/** `key="value" key='value' key=value flag` → a record (a bare flag is ""). */
function attributes(raw: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const match of raw.matchAll(/([\w.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'}]+)))?/g)) {
        out[match[1]!] = match[2] ?? match[3] ?? match[4] ?? "";
    }
    return out;
}
