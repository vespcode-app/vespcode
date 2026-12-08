import { use, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { openFileTab } from "@/features/editor/open";
import { FileIcon } from "@/ui";
import { ChatCwd } from "./context";
import { resolveFileRef } from "./filePaths";
import { blockClassName } from "./line";
import { shortPath, type Found, type FoundLine } from "./tools";

/** Files listed before "N more". */
const MAX_FILES = 20;

/** Lines shown per file before "N more". */
const MAX_LINES = 4;

const rowClassName =
    "-mx-1.5 flex h-5.5 min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 text-left transition-colors duration-150 hover:bg-hover";

/** Opens a found file in a tab, at a line when given. */
function useOpen() {
    const cwd = use(ChatCwd);
    return (path: string, line?: number) => {
        const target = resolveFileRef(cwd, { path: path.replace(/\\/g, "/") });
        if (target) openFileTab(target.cwd, target.path, line ? { line } : undefined);
    };
}

/** A path under the chat's folder: its folder muted and cut short first, its name whole. */
function PathText({ path }: { path: string }) {
    const cwd = use(ChatCwd);
    const short = shortPath(path, cwd).replace(/\\/g, "/");
    const cut = short.lastIndexOf("/") + 1;
    return (
        <span className="flex min-w-0">
            {cut > 0 && <span className="min-w-0 truncate text-muted">{short.slice(0, cut)}</span>}
            <span className="shrink-0 text-text">{short.slice(cut)}</span>
        </span>
    );
}

function More({ n, unit, onClick, className }: { n: number; unit: [string, string]; onClick: () => void; className?: string }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={cn("h-5.5 cursor-pointer text-left text-muted transition-colors hover:text-text", className)}
        >
            {n.toLocaleString()} more {n === 1 ? unit[0] : unit[1]}
        </button>
    );
}

/** The search's pattern as a highlighter, when it reads as a JS regex. */
function highlighter(pattern: string | undefined): RegExp | undefined {
    if (!pattern) return undefined;
    try {
        return new RegExp(pattern, "g");
    } catch {
        return undefined;
    }
}

function Highlighted({ text, re }: { text: string; re?: RegExp }) {
    if (!re) return text;
    const out: ReactNode[] = [];
    let last = 0;
    for (const m of text.matchAll(re)) {
        if (!m[0]) break;
        out.push(text.slice(last, m.index));
        out.push(
            <mark key={m.index} className="rounded-[2px] bg-text/10 text-text">
                {m[0]}
            </mark>
        );
        last = m.index + m[0].length;
    }
    out.push(text.slice(last));
    return out;
}

function FileList({ files }: { files: string[] }) {
    const open = useOpen();
    const [all, setAll] = useState(false);
    const shown = all ? files : files.slice(0, MAX_FILES);
    return (
        <>
            {shown.map((file, i) => (
                <button key={i} type="button" className={rowClassName} onClick={() => open(file)}>
                    <FileIcon name={file} className="size-4" />
                    <PathText path={file} />
                </button>
            ))}
            {!all && files.length > MAX_FILES && (
                <More n={files.length - MAX_FILES} unit={["file", "files"]} onClick={() => setAll(true)} />
            )}
        </>
    );
}

function MatchFile({ path, lines, re }: { path: string; lines: FoundLine[]; re?: RegExp }) {
    const open = useOpen();
    const [all, setAll] = useState(false);
    const shown = all ? lines : lines.slice(0, MAX_LINES);
    const hits = lines.filter((l) => !l.context).length;
    return (
        <div className="flex flex-col">
            <button type="button" className={rowClassName} onClick={() => open(path, lines.find((l) => !l.context)?.line)}>
                <FileIcon name={path} className="size-4" />
                <PathText path={path} />
                <span className="ml-auto shrink-0 pl-3 text-muted tabular-nums">{hits}</span>
            </button>
            {shown.map((l, i) => (
                <button
                    key={i}
                    type="button"
                    className={cn(rowClassName, "group/match gap-3", l.context ? "text-muted/60" : "text-muted")}
                    onClick={() => open(path, l.line)}
                >
                    <span className="w-[4ch] shrink-0 text-right text-muted/60 tabular-nums">{l.line}</span>
                    <span className="min-w-0 truncate font-mono whitespace-pre transition-colors duration-150 group-hover/match:text-text">
                        <Highlighted text={l.text.trim()} re={l.context ? undefined : re} />
                    </span>
                </button>
            ))}
            {!all && lines.length > MAX_LINES && (
                <More
                    n={lines.length - MAX_LINES}
                    unit={["line", "lines"]}
                    onClick={() => setAll(true)}
                    className="pl-[calc(4ch+12px)]"
                />
            )}
        </div>
    );
}

function MatchList({ matches, re }: { matches: [string, FoundLine[]][]; re?: RegExp }) {
    const [all, setAll] = useState(false);
    const shown = all ? matches : matches.slice(0, MAX_FILES);
    return (
        <div className="flex flex-col gap-1.5">
            {shown.map(([path, lines]) => (
                <MatchFile key={path} path={path} lines={lines} re={re} />
            ))}
            {!all && matches.length > MAX_FILES && (
                <More n={matches.length - MAX_FILES} unit={["file", "files"]} onClick={() => setAll(true)} />
            )}
        </div>
    );
}

/**
 * What a search or listing found: its files, each opening in a tab; for a
 * search's matching lines, each under its file with its number and the
 * pattern marked, opening at that line.
 */
export function SearchResults({ found, pattern }: { found: Found; pattern?: string }) {
    return (
        <div className={cn(blockClassName, "flex flex-col py-1.5 text-xs")}>
            {"files" in found ? (
                <FileList files={found.files} />
            ) : (
                <MatchList matches={found.matches} re={highlighter(pattern)} />
            )}
        </div>
    );
}
