import {
    BookOpenIcon,
    FileIcon,
    FilePlusIcon,
    FolderOpenIcon,
    GlobeIcon,
    ListChecksIcon,
    MagnifyingGlassIcon,
    PencilSimpleIcon,
    PlugsConnectedIcon,
    PuzzlePieceIcon,
    RobotIcon,
    StopIcon,
    TerminalIcon,
    TerminalWindowIcon,
    ToolboxIcon
} from "@phosphor-icons/react";
import type { ComponentType } from "react";
import type { MessagePart, ToolCall } from "@/proto";
import type { JsonValue } from "@/proto/serde_json/JsonValue";
import type { ToolPart } from "../fold";
import { VespCodeIcon } from "./VespCodeIcon";

export type { ToolPart };

/**
 * Whether `server` is VespCode's own MCP server (`McpServer::VESPCODE`), whose
 * tools get the app's mark; `outcode` in chats from before the rename.
 */
export function isOwnServer(server: string): boolean {
    return server === "vespcode" || server === "outcode";
}
type ReasoningPart = Extract<MessagePart, { kind: "reasoning" }>;

/**
 * One line in a tool group: a call, a run of back-to-back file changes (two
 * or more, any files), or a thought riding along with them.
 */
export type GroupItem =
    /** `repeats`: the same call again, back to back (polling a chat, say), on this one line. */
    | { kind: "call"; part: ToolPart; repeats?: ToolPart[] }
    | { kind: "edits"; parts: ToolPart[] }
    | { kind: "reads"; parts: ToolPart[] }
    | { kind: "searches"; parts: ToolPart[] }
    | { kind: "thought"; part: ReasoningPart; live: boolean };

/** An item folding a run of calls into one line. */
export type RunItem = Extract<GroupItem, { kind: "edits" | "reads" | "searches" }>;

export const isRun = (item: GroupItem): item is RunItem =>
    item.kind === "edits" || item.kind === "reads" || item.kind === "searches";

/** The first part of an item: what keys its row, so the row stays put as it grows. */
export function itemKey(item: GroupItem): string {
    return isRun(item) ? item.parts[0]!.id : item.part.id;
}

/** A call item's latest run: what its line shows. */
export function latestOf(item: Extract<GroupItem, { kind: "call" }>): ToolPart {
    return item.repeats?.at(-1) ?? item.part;
}

/** The file a call changes, when it's a write or an edit. */
function changedPath(call: ToolCall): string | undefined {
    return call.kind === "writeFile" || call.kind === "editFile" ? call.path : undefined;
}

/** A path as a comparison key: forward slashes, case folded on a Windows drive. */
function pathKey(path: string): string {
    const p = path.replace(/\\/g, "/");
    return /^[a-z]:/i.test(p) ? p.toLowerCase() : p;
}

/** The distinct files a run of changes touched, in first-touched order. */
export function editedFiles(parts: ToolPart[]): string[] {
    const files = new Map<string, string>();
    for (const part of parts) {
        const path = changedPath(part.call);
        if (path && !files.has(pathKey(path))) files.set(pathKey(path), path);
    }
    return [...files.values()];
}

const isChange = (part: ToolPart) => !part.isError && changedPath(part.call) !== undefined;
const isRead = (part: ToolPart) => !part.isError && part.call.kind === "readFile";
const isSearch = (part: ToolPart) => !part.isError && (part.call.kind === "search" || part.call.kind === "glob");

/** A call as compared for repeats: a command's description is the agent's wording, not the call. */
function repeatKey(call: ToolCall): string {
    return JSON.stringify(call.kind === "exec" ? { ...call, description: undefined } : call);
}

/** The same call made again with the same outcome so far. */
function isRepeat(a: ToolPart, b: ToolPart): boolean {
    return a.isError === b.isError && a.call.kind !== "todo" && repeatKey(a.call) === repeatKey(b.call);
}

/**
 * Adds a call to a group, folding it into the line before when both change
 * files, both read files, both search, or it's the same call again:
 * consecutive only, so rows never move while a turn streams. A failed
 * change, read or search stands on its own and ends the run.
 */
export function pushCall(items: GroupItem[], part: ToolPart) {
    const prev = items.at(-1);
    for (const [kind, test] of [
        ["edits", isChange],
        ["reads", isRead],
        ["searches", isSearch]
    ] as const) {
        if (!test(part)) continue;
        if (prev?.kind === kind) {
            prev.parts.push(part);
            return;
        }
        if (prev?.kind === "call" && !prev.repeats && test(prev.part)) {
            items[items.length - 1] = { kind, parts: [prev.part, part] };
            return;
        }
    }
    if (prev?.kind === "call" && isRepeat(latestOf(prev), part)) {
        prev.repeats = [...(prev.repeats ?? []), part];
        return;
    }
    items.push({ kind: "call", part });
}

/**
 * A call still waiting for its result while the turn runs, or a subagent
 * still working (in the background, it outlives its turn).
 */
export function isRunning(part: ToolPart, streaming: boolean) {
    return (streaming && !part.resolved) || part.subagent === "running";
}

/** `path` relative to `cwd` when it's inside it. */
export function shortPath(path: string, cwd: string | undefined): string {
    if (!cwd) return path;
    const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
    const p = norm(path);
    const base = norm(cwd);
    const insensitive = /^[a-z]:/i.test(base);
    const starts = insensitive
        ? p.toLowerCase().startsWith(`${base.toLowerCase()}/`)
        : p.startsWith(`${base}/`);
    return starts ? p.slice(base.length + 1) : path;
}

/** The one file a call touched, shown as a file badge instead of text. */
export function pathOf(call: ToolCall): string | undefined {
    return call.kind === "readFile" ? call.path : changedPath(call);
}

/** A rail icon: a phosphor icon or one of ours, sized and coloured by `className`. */
export type ToolIcon = ComponentType<{ className?: string }>;

function stringField(input: JsonValue | undefined, key: string): string | undefined {
    if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
    const value = input[key];
    return typeof value === "string" ? value : undefined;
}

/**
 * An MCP server's name as people know it: Claude's connector and plugin
 * prefixes (`claude_ai_Gmail`, `plugin_context7_context7`) peeled,
 * separators as spaces, all-lowercase words capitalized.
 */
function serverLabel(server: string): string {
    const peeled = server.replace(/^claude_ai_/, "").replace(/^plugin_[^_]+_/, "");
    return singleLine(peeled.replace(/[_-]+/g, " "))
        .split(" ")
        .map((word) => (word === word.toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word))
        .join(" ");
}

/** A tool's name as words: `get_file_contents` → "get file contents", `browserClick` → "browser click". */
function toolWords(tool: string): string {
    return singleLine(tool.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ")).toLowerCase();
}

/** `text` with its first letter capitalized. */
function sentenceCase(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The input's most telling value: a string under a well-known key, else its first short string. */
function mainArg(input: JsonValue | undefined): string {
    if (!input || typeof input !== "object" || Array.isArray(input)) return "";
    for (const key of ["query", "q", "url", "uri", "path", "file_path", "command", "name", "title", "id"]) {
        const value = stringField(input, key);
        if (value?.trim()) return value;
    }
    for (const value of Object.values(input)) {
        if (typeof value === "string" && value.trim() && value.length <= 200) return value;
    }
    return "";
}

/** Claude's own tools for MCP resources, by what they do. */
const MCP_RESOURCE_TOOLS: Record<string, string> = {
    ListMcpResourcesTool: "List resources",
    ReadMcpResourceTool: "Read resource",
    ReadMcpResourceDirTool: "List resources"
};

function mcpResourceTool(call: ToolCall): string | undefined {
    return call.kind === "unknown" ? MCP_RESOURCE_TOOLS[call.name] : undefined;
}

/** "Gmail · uri" for a resource call: the server it asked, then what it asked for. */
function mcpResourceDetail(call: ToolCall): string {
    const input = call.kind === "unknown" ? call.input : undefined;
    const server = stringField(input, "server");
    const target = stringField(input, "uri") ?? stringField(input, "path") ?? "";
    return [server && serverLabel(server), target].filter(Boolean).join(" · ");
}

/**
 * Claude's deferred-tool loader: `select:A,B` loads those tools, anything
 * else searches. `query` is as sent (untrimmed); undefined without one.
 */
export function toolSearch(call: ToolCall): { select: string[] | undefined; query?: string } | undefined {
    if (call.kind !== "unknown" || call.name !== "ToolSearch") return undefined;
    const query = stringField(call.input, "query");
    const raw = query?.trim() ?? "";
    const select = raw.startsWith("select:")
        ? raw
              .slice("select:".length)
              .split(",")
              .map((name) => name.trim())
              .filter(Boolean)
        : undefined;
    return { select, query };
}

/** Claude's skill loader: the skill's name and the arguments it was handed. */
export function skillOf(call: ToolCall): { name: string; args: string } | undefined {
    if (call.kind !== "unknown" || call.name !== "Skill") return undefined;
    return {
        name: stringField(call.input, "skill")?.trim() ?? "",
        args: stringField(call.input, "args")?.trim() ?? ""
    };
}

/** Claude's background-task tools (and their older Bash-only names) by what they do. */
const TASK_TOOLS: Record<string, { label: string; icon: ToolIcon }> = {
    TaskStop: { label: "Stop task", icon: StopIcon },
    KillShell: { label: "Stop task", icon: StopIcon },
    TaskOutput: { label: "Task output", icon: TerminalIcon },
    BashOutput: { label: "Task output", icon: TerminalIcon }
};

function taskTool(call: ToolCall) {
    return call.kind === "unknown" ? TASK_TOOLS[call.name] : undefined;
}

/**
 * What a task tool acted on: the command its result names (`TaskStop`
 * answers `{ message, task_id, command }`), else the task id it was given.
 */
function taskDetail(call: ToolCall, output: string | undefined): string {
    const input = call.kind === "unknown" ? call.input : undefined;
    const id =
        stringField(input, "task_id") ?? stringField(input, "shell_id") ?? stringField(input, "bash_id") ?? "";
    if (output?.trimStart().startsWith("{")) {
        try {
            const parsed: unknown = JSON.parse(output);
            const command = (parsed as { command?: unknown } | null)?.command;
            if (typeof command === "string" && command.trim()) return command;
        } catch {
            // Not the JSON shape; the id will do.
        }
    }
    return id;
}

export function iconOf(call: ToolCall): ToolIcon {
    if (toolSearch(call)) return ToolboxIcon;
    if (skillOf(call)) return BookOpenIcon;
    if (mcpResourceTool(call)) return PlugsConnectedIcon;
    const task = taskTool(call);
    if (task) return task.icon;
    switch (call.kind) {
        case "exec":
            return TerminalWindowIcon;
        case "readFile":
            return FileIcon;
        case "writeFile":
            return FilePlusIcon;
        case "editFile":
            return PencilSimpleIcon;
        case "search":
            return MagnifyingGlassIcon;
        case "glob":
            return FolderOpenIcon;
        case "webFetch":
        case "webSearch":
            return GlobeIcon;
        case "todo":
            return ListChecksIcon;
        case "mcp":
            if (!isOwnServer(call.server)) return PlugsConnectedIcon;
            // Its browser tools act on a page, as a fetch reads one.
            return call.tool.startsWith("browser_") ? GlobeIcon : VespCodeIcon;
        case "subagent":
            return RobotIcon;
        default:
            return PuzzlePieceIcon;
    }
}

/**
 * A thought's one-line preview for its row: a `**Heading**` line — the
 * latest while it's live, so the row follows along, else the first —
 * otherwise the first sentence; Markdown flattened to plain text.
 */
export function thoughtPreview(markdown: string, live: boolean): string {
    const headings = [...markdown.matchAll(/^[ \t]*\*\*([^*\r\n]+)\*\*[ \t]*\r?$/gm)].map((m) => m[1]);
    const heading = live ? headings.at(-1) : headings[0];
    const text = singleLine(
        (heading ?? markdown)
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/^[ \t]*(?:#{1,6}|[-*+>]|\d+\.)[ \t]+/gm, "")
            .replace(/`+|\*\*|~~/g, "")
            .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
    );
    if (heading !== undefined) return text;
    const end = /[.?!:]["'”’)]?(?=\s)/.exec(text);
    return end ? text.slice(0, end.index + end[0].length) : text;
}

/** Whitespace runs folded to single spaces, for one-line slots. */
export function singleLine(text: string) {
    return text.split(/\s+/).filter(Boolean).join(" ");
}

/**
 * A call's label and one-line detail: "Run  cargo test", "Edit  lib.rs".
 * `output` is the call's result, for tools whose detail is only known then.
 */
export function chipContent(
    call: ToolCall,
    cwd?: string,
    output?: string
): { label: string; detail: string } {
    const chip = (label: string, detail: string) => ({ label, detail: singleLine(detail) });
    const search = toolSearch(call);
    if (search) {
        return search.select
            ? chip("Load tools", search.select.join(", "))
            : chip("Find tools", search.query ?? "");
    }
    const skill = skillOf(call);
    if (skill) return chip("Skill", skill.name);
    const resource = mcpResourceTool(call);
    if (resource) return chip(resource, mcpResourceDetail(call));
    const task = taskTool(call);
    if (task) return chip(task.label, taskDetail(call, output));
    switch (call.kind) {
        case "exec":
            return chip("Run", call.command);
        case "readFile":
            return chip("Read", call.path);
        case "writeFile":
            return chip("Write", call.path);
        case "editFile":
            return chip("Edit", call.path);
        case "search":
            return chip(
                "Search",
                call.path ? `${call.pattern} in ${shortPath(call.path, cwd)}` : call.pattern
            );
        case "glob":
            return chip("Glob", call.pattern);
        case "webFetch":
            return chip("Fetch", call.url);
        case "webSearch":
            return chip("Web", call.query);
        case "todo": {
            const done = call.items.filter((i) => i.status === "completed").length;
            return chip("Todo", call.items.length ? `${done}/${call.items.length} done` : "");
        }
        case "mcp":
            // The tool says what it did, as the other lines' verbs do; its server and argument follow.
            return chip(
                sentenceCase(toolWords(call.tool)),
                [serverLabel(call.server), mainArg(call.input)].filter(Boolean).join(" · ")
            );
        case "subagent":
            return chip("Agent", [call.agent, call.description].filter(Boolean).join(" · "));
        case "unknown":
            return chip(sentenceCase(toolWords(call.name)) || "Tool", mainArg(call.input));
    }
}

/** A leading `cd <dir> &&` (or `;`): it only says where the rest runs. */
const LEADING_CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;)\s*/;

/** A command as a line shows it: without a leading `cd` into where it runs. */
export function commandShown(command: string): string {
    const rest = command.replace(LEADING_CD, "");
    return rest.trim() ? rest : command;
}

/** VespCode's own tools as a line says them: `[running, done]` verbs, and the input key naming what they acted on. */
const OWN_TOOLS: Record<string, { tenses: [string, string]; arg?: string }> = {
    browser_open: { tenses: ["Opening tab", "Opened tab"], arg: "url" },
    browser_navigate: { tenses: ["Going to", "Went to"], arg: "url" },
    browser_back: { tenses: ["Going back", "Went back"] },
    browser_forward: { tenses: ["Going forward", "Went forward"] },
    browser_reload: { tenses: ["Reloading page", "Reloaded page"] },
    browser_close: { tenses: ["Closing tab", "Closed tab"] },
    browser_resize: { tenses: ["Resizing tab", "Resized tab"] },
    browser_tabs: { tenses: ["Listing tabs", "Listed tabs"] },
    browser_status: { tenses: ["Checking tab", "Checked tab"] },
    browser_snapshot: { tenses: ["Reading page", "Read page"] },
    browser_screenshot: { tenses: ["Taking screenshot", "Took screenshot"] },
    browser_click: { tenses: ["Clicking", "Clicked"], arg: "target" },
    browser_hover: { tenses: ["Hovering", "Hovered"], arg: "target" },
    browser_type: { tenses: ["Typing", "Typed"], arg: "text" },
    browser_press_key: { tenses: ["Pressing", "Pressed"], arg: "key" },
    browser_wait_for: { tenses: ["Waiting for", "Waited for"], arg: "text" },
    browser_logs: { tenses: ["Reading logs", "Read logs"] },
    browser_run: { tenses: ["Running script", "Ran script"] },
    browser_upload: { tenses: ["Uploading", "Uploaded"] },
    start_chat: { tenses: ["Starting chat", "Started chat"], arg: "title" },
    message_chat: { tenses: ["Messaging", "Messaged"] },
    wait_chat: { tenses: ["Waiting on", "Waited on"] },
    stop_chat: { tenses: ["Stopping", "Stopped"] },
    list_chats: { tenses: ["Listing chats", "Listed chats"] },
    list_agents: { tenses: ["Listing agents", "Listed agents"] },
    whoami: { tenses: ["Looking up this chat", "Looked up this chat"] },
    request_secret: { tenses: ["Asking for secret", "Asked for secret"], arg: "name" },
    preview_html: { tenses: ["Checking page", "Checked page"] }
};

/** The chat one of VespCode's chat tools acts on. */
export function chatIdOf(call: ToolCall): string | undefined {
    return call.kind === "mcp" && isOwnServer(call.server) ? stringField(call.input, "chatId") : undefined;
}

/** A browser tool's own account of what it did: `{ did: "Clicked button “Sign in”" }`. */
function didOf(output: string | undefined): string | undefined {
    if (!output?.trimStart().startsWith("{")) return undefined;
    try {
        const did = (JSON.parse(output) as { did?: unknown } | null)?.did;
        return typeof did === "string" && did.trim() ? did : undefined;
    } catch {
        return undefined;
    }
}

/** What the agent was told when the user turned a call down, per CLI. */
const DENIED = [
    /The user did not allow this/,
    /The user declined this/,
    /The user doesn't want to proceed/,
    /tool use was rejected/i
];

/** A call the user turned down rather than one that failed. */
export function isDenied(part: ToolPart): boolean {
    return part.isError && !!part.output && DENIED.some((re) => re.test(part.output!));
}

/** Why a call failed, in a word or two from its output; "failed" when it doesn't say. */
export function failureOf(part: ToolPart): string {
    const out = part.output ?? "";
    const exit = /\bexit(?:ed with)? code:?\s*(-?\d+)/i.exec(out);
    if (part.call.kind === "exec" && exit) return `exit ${exit[1]}`;
    if (/String to replace not found/i.test(out)) return "no match";
    if (/matches of the string to replace/i.test(out)) return "several matches";
    if (/has not been read yet/i.test(out)) return "not read first";
    if (/does not exist|no such file|ENOENT|cannot find (?:the )?(?:file|path)/i.test(out)) return "not found";
    if (/timed out/i.test(out)) return "timed out";
    if (/permission denied|EACCES|EPERM|access is denied/i.test(out)) return "no permission";
    if (exit) return `exit ${exit[1]}`;
    return "failed";
}

type HitUnit = "file" | "line" | "match" | "occurrence";

/** What a search or listing found: how many of what, and (for matches) in how many files. */
type Hits = { n: number; unit: HitUnit; files?: number };

const PLURALS: Record<HitUnit, string> = { file: "files", line: "lines", match: "matches", occurrence: "occurrences" };
const sayHits = (n: number, unit: HitUnit) => plural(n, unit, PLURALS[unit]);

/** What a search or listing found, from Claude's result text. */
function hitsIn(call: ToolCall, output: string | undefined): Hits | undefined {
    if (!output) return undefined;
    if (call.kind === "search") {
        const found = /^Found (\d+) (file|line|match|occurrence)/m.exec(output);
        if (found) return { n: Number(found[1]), unit: found[2] as HitUnit };
        if (/^No (?:files|matches) found/m.test(output)) return { n: 0, unit: "match" };
        const lines = output.split("\n").filter((l) => l.trim() && !l.startsWith("(") && l !== "--");
        // Match lines, `path:12:text` (context lines use `-`): how many, and in how many files.
        const hits = lines.flatMap((l) => {
            const m = /^(.+?):(\d+):/.exec(l);
            return m ? [m[1]!] : [];
        });
        if (hits.length) return { n: hits.length, unit: "match", files: new Set(hits).size };
        return lines.length ? { n: lines.length, unit: "file" } : undefined;
    }
    if (call.kind === "glob") {
        if (/^No files found/m.test(output)) return { n: 0, unit: "file" };
        const n = output.split("\n").filter((l) => l.trim() && !l.startsWith("(")).length;
        return n ? { n, unit: "file" } : undefined;
    }
    return undefined;
}

/** A search's or listing's hits as its line says them: "3 files", "6 matches in 2 files", "no matches". */
function hitsOf(call: ToolCall, output: string | undefined): string | undefined {
    const hits = hitsIn(call, output);
    if (!hits) return undefined;
    if (!hits.n) return hits.unit === "file" && call.kind === "glob" ? "no files" : "no matches";
    const said = sayHits(hits.n, hits.unit);
    return hits.files && hits.files > 1 ? `${said} in ${plural(hits.files, "file", "files")}` : said;
}

/** A run of searches' hits added up by what they counted: "18 matches · 148 files"; "no matches" for none. */
export function runHits(parts: ToolPart[]): string | undefined {
    const totals = new Map<HitUnit, number>();
    let any = false;
    for (const part of parts) {
        const hits = !part.isError ? hitsIn(part.call, part.output) : undefined;
        if (!hits) continue;
        any = true;
        if (hits.n) totals.set(hits.unit, (totals.get(hits.unit) ?? 0) + hits.n);
    }
    if (!any) return undefined;
    if (!totals.size) return "no matches";
    return [...totals].map(([unit, n]) => sayHits(n, unit)).join(" · ");
}

/** What a search or listing looked for, as its line says it: a pattern in quotes, a glob as is. */
export function searchTarget(call: ToolCall): string | undefined {
    if (call.kind === "search") return singleLine(`“${call.pattern}”`);
    if (call.kind === "glob") return singleLine(call.pattern);
    return undefined;
}

/** The lines a partial read covered: `L500–579`. */
export function readRange(call: ToolCall): string | undefined {
    if (call.kind !== "readFile" || (call.offset === undefined && call.limit === undefined)) return undefined;
    const from = call.offset ?? 1;
    return call.limit !== undefined ? `L${from}–${from + call.limit - 1}` : `from L${from}`;
}

/** A browser element reference (`e12`) means nothing on its own. */
const isRef = (target: string) => /^e\d+$/.test(target.trim());

/**
 * A call's line in a tool group: its label in the line's tense, what it acted
 * on, whether that's the quieter half (a command after its description), and
 * a trailing note (hits, a range). `chatName` names a chat by id.
 */
export function lineContent(
    part: ToolPart,
    running: boolean,
    cwd?: string,
    chatName?: string
): { label: string; detail: string; quiet?: boolean; note?: string } {
    const { call, output } = part;
    if (call.kind === "exec") {
        const command = singleLine(commandShown(call.command));
        const description = call.description?.trim();
        if (description) return { label: sentenceCase(singleLine(description)), detail: command, quiet: true };
        return { label: lineLabel("Run", running), detail: command };
    }
    if (call.kind === "search") {
        const where = call.path && shortPath(call.path, cwd);
        const inCwd = !!cwd && !!call.path && pathKey(call.path).replace(/\/+$/, "") === pathKey(cwd).replace(/\/+$/, "");
        const detail = singleLine(`“${call.pattern}”${where && !inCwd ? ` in ${where}` : ""}`);
        return { label: lineLabel("Search", running), detail, note: part.isError ? undefined : hitsOf(call, output) };
    }
    if (call.kind === "glob") {
        return {
            label: lineLabel("Glob", running),
            detail: call.pattern,
            note: part.isError ? undefined : hitsOf(call, output)
        };
    }
    if (call.kind === "mcp" && isOwnServer(call.server)) {
        const own = OWN_TOOLS[call.tool];
        const did = !part.isError ? didOf(output) : undefined;
        if (did) {
            const space = did.indexOf(" ");
            return space < 0 ? { label: did, detail: "" } : { label: did.slice(0, space), detail: did.slice(space + 1) };
        }
        const arg = own?.arg ? (stringField(call.input, own.arg) ?? "") : mainArg(call.input);
        const named = chatIdOf(call) ? chatName && `“${chatName}”` : undefined;
        const detail = named ?? (isRef(arg) ? "" : singleLine(arg));
        if (own) return { label: own.tenses[running ? 0 : 1], detail };
        return { label: sentenceCase(toolWords(call.tool)), detail };
    }
    const { label, detail } = chipContent(call, cwd, output);
    return { label: lineLabel(label, running), detail };
}

/** Loading deferred tools: how a CLI works, not what the agent did. */
export function isPlumbing(part: MessagePart): boolean {
    return part.kind === "tool" && !!toolSearch(part.call);
}

/** `chipContent` labels as a line says them: while running, then once done. */
const TENSES: Record<string, [running: string, done: string]> = {
    Run: ["Running", "Ran"],
    Read: ["Reading", "Read"],
    Write: ["Writing", "Wrote"],
    Edit: ["Editing", "Edited"],
    Search: ["Searching", "Searched"],
    Glob: ["Listing", "Listed"],
    Fetch: ["Fetching", "Fetched"],
    Web: ["Searching web", "Searched web"],
    Todo: ["Updating todos", "Todos"],
    "Load tools": ["Loading tools", "Loaded tools"],
    "Find tools": ["Finding tools", "Found tools"],
    Agent: ["Running agent", "Agent"]
};

/** A call's label in the tense of its line: "Running" while it runs, "Ran" after. */
export function lineLabel(label: string, running: boolean): string {
    const tenses = TENSES[label];
    return tenses ? tenses[running ? 0 : 1] : label;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Lines added and removed. */
export type LineCounts = { added: number; removed: number };

type SummarySegment = { text: string; danger?: boolean; counts?: LineCounts };

/** A header count: how many, and whether any of them is still going. */
type Tally = { n: number; live: boolean };

/**
 * The group header: "Thought process · Ran 3 commands · edited 2 files
 * +40 −6 · 1 failed · 1 denied". Thoughts first, then calls by kind in a
 * fixed order, changed and read files counted once each (written when only
 * ever written, else edited, each with the lines `diffOf` says its changes
 * added and removed), the browser as one segment, failures and calls the
 * user turned down last. A kind with a call still running says so:
 * "running 2 commands", "thinking". Only the leading letter is capitalized.
 */
export function summarize(
    items: GroupItem[],
    streaming: boolean,
    diffOf?: (part: ToolPart) => LineCounts | undefined
): SummarySegment[] {
    const tally = () => ({ n: 0, live: false });
    const thoughts = tally();
    const commands = tally();
    const searches = tally();
    const web = tally();
    const fetches = tally();
    const todos = tally();
    const agents = tally();
    const browser = tally();
    const other = tally();
    let failed = 0;
    let denied = 0;
    // Changed files by key: whether an edit touched it, whether a change to it still runs, and its line counts.
    const files = new Map<string, { edited: boolean; live: boolean } & LineCounts>();
    // Read files by key: whether a read of it still runs.
    const read = new Map<string, boolean>();
    const count = (t: Tally, live: boolean) => {
        t.n++;
        t.live ||= live;
    };
    const change = (part: ToolPart) => {
        const path = changedPath(part.call);
        if (!path) return;
        const key = pathKey(path);
        const file = files.get(key) ?? { edited: false, live: false, added: 0, removed: 0 };
        file.edited ||= part.call.kind === "editFile";
        file.live ||= isRunning(part, streaming);
        // A failed change changed nothing.
        const diff = part.isError ? undefined : diffOf?.(part);
        file.added += diff?.added ?? 0;
        file.removed += diff?.removed ?? 0;
        files.set(key, file);
    };
    const add = (part: ToolPart) => {
        const { call } = part;
        const live = isRunning(part, streaming);
        if (isDenied(part)) denied++;
        else if (part.isError) failed++;
        switch (call.kind) {
            case "exec":
                count(commands, live);
                break;
            case "writeFile":
            case "editFile":
                change(part);
                break;
            case "readFile": {
                // A failed read read nothing: "1 failed" already counts it.
                if (part.isError) break;
                const key = pathKey(call.path);
                read.set(key, (read.get(key) ?? false) || live);
                break;
            }
            case "search":
            case "glob":
                count(searches, live);
                break;
            case "webSearch":
                count(web, live);
                break;
            case "webFetch":
                count(fetches, live);
                break;
            case "todo":
                count(todos, live);
                break;
            case "subagent":
                count(agents, live);
                break;
            case "mcp":
                count(isOwnServer(call.server) && call.tool.startsWith("browser_") ? browser : other, live);
                break;
            default:
                count(other, live);
        }
    };

    for (const item of items) {
        if (item.kind === "thought") count(thoughts, item.live);
        else if (item.kind === "call") [item.part, ...(item.repeats ?? [])].forEach(add);
        else item.parts.forEach(add);
    }

    const edited = { ...tally(), added: 0, removed: 0 };
    const written = { ...tally(), added: 0, removed: 0 };
    for (const file of files.values()) {
        const t = file.edited ? edited : written;
        count(t, file.live);
        t.added += file.added;
        t.removed += file.removed;
    }
    const reads = tally();
    for (const live of read.values()) count(reads, live);

    const segments: SummarySegment[] = [];
    // `[running, done]` verbs before the count.
    const say = (t: Tally, [running, done]: [string, string], noun?: [string, string], counts?: LineCounts) => {
        if (!t.n) return;
        const verb = t.live ? running : done;
        segments.push({
            text: noun ? `${verb} ${plural(t.n, ...noun)}` : verb,
            counts: counts && (counts.added || counts.removed) ? { added: counts.added, removed: counts.removed } : undefined
        });
    };
    if (thoughts.n) {
        segments.push({
            text: thoughts.live ? "thinking" : thoughts.n === 1 ? "thought process" : `thought ${thoughts.n} times`
        });
    }
    say(commands, ["running", "ran"], ["command", "commands"]);
    say(edited, ["editing", "edited"], ["file", "files"], edited);
    say(written, ["writing", "wrote"], ["file", "files"], written);
    say(reads, ["reading", "read"], ["file", "files"]);
    // "Searching" alone while live: "searching 2 times" reads wrong.
    if (searches.live) segments.push({ text: "searching" });
    else if (searches.n === 1) segments.push({ text: "searched once" });
    else say(searches, ["searching", "searched"], ["time", "times"]);
    say(web, ["searching the web", "searched the web"]);
    say(fetches, ["fetching", "fetched"], ["page", "pages"]);
    say(todos, ["updating todos", "updated todos"]);
    say(agents, ["running", "ran"], ["agent", "agents"]);
    say(browser, ["using the browser", "used the browser"]);
    say(other, ["calling", "called"], ["tool", "tools"]);
    if (segments.length === 0) segments.push({ text: plural(items.length, "tool", "tools") });
    if (failed) segments.push({ text: `${failed} failed`, danger: true });
    if (denied) segments.push({ text: `${denied} denied` });

    const first = segments[0]!;
    first.text = first.text.charAt(0).toUpperCase() + first.text.slice(1);
    return segments;
}
