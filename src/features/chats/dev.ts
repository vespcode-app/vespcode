import type {
    AgentEvent,
    Attachment,
    Chat,
    ChatConfig,
    ChatsUpdate,
    ContextBreakdown,
    Handoff,
    HandoffMode,
    HarnessId,
    InputRequest,
    InputResponse,
    Message,
    MessagesUpdate,
    NewWorktree,
    QueuedPrompt,
    SecretRequest,
    Session,
    SlashCommand,
    TurnCheckpoint,
    WorktreeStep
} from "@/proto";
import { COMPACT_BEFORE_EXPIRY_MS, PROMPT_CACHE_TTL_MS } from "@/features/chat/compaction";
import { foldEvent, stampEvent } from "@/features/chat/fold";
import { baseName } from "@/lib/paths";
import { DEV_COMPACT_SOON_MS, devCompact, type DevCompact } from "./devCompaction";

/**
 * `bun run dev`'s stand-in for the engine: chats and messages in memory
 * (seeded with a few, so the sidebar has something to show), turns
 * scripted. A prompt asking for a plan, a question or (outside full access)
 * a command waits on it, as does one for a secret ("everything" asks for
 * those at once); one for subagents starts several; one with "tools" makes
 * every kind of tool call. `?compact=<state>` adds a chat in
 * that state of compaction (`devCompaction.ts`).
 */

type Sink<T> = (update: T) => void;

const chats: Chat[] = [];
const messages = new Map<string, Message[]>();
const checkpoints = new Map<string, TurnCheckpoint[]>();
/** Chats' checkpoints before their latest restore, to take it back. */
const unrestored = new Map<string, TurnCheckpoint[]>();
const sessions = new Map<string, Session>();
const timers = new Map<string, number>();
/** What each running turn still has to play, and what it waits on. */
const scripts = new Map<string, { reply: string; events: Step[]; waiting: string[]; hold?: number }>();

/** A script's step: an event, or a wait of some ticks (so a call runs long enough to say how long it took). */
type Step = AgentEvent | { type: "pause"; ticks: number };
const chatSinks = new Set<Sink<ChatsUpdate>>();
const messageSinks = new Map<string, Set<Sink<MessagesUpdate>>>();
const urls = new Map<string, string>();

const HOUR = 3_600_000;

/** A seeded chat's config: `harness`'s default model, full access. */
const seedConfig = (harness: HarnessId = "claude"): ChatConfig => ({
    harness,
    modelOptions: {},
    access: "full-access",
    plan: false
});

const DEV_COMMANDS: SlashCommand[] = [
    { name: "compact", description: "Free up context by summarizing the conversation", inputHint: "<instructions>", kind: "command" },
    { name: "context", description: "Show what fills the context window", kind: "command" },
    { name: "cost", description: "Show the session's cost and duration", kind: "command" },
    { name: "init", description: "Write a CLAUDE.md describing the codebase", kind: "command" },
    { name: "review", description: "Review a pull request", kind: "command" },
    { name: "simplify", description: "Review changed code for reuse and simplification", kind: "skill" }
];

function seed() {
    const now = Date.now();
    const chat = (cwd: string, title: string | undefined, ago: number, extra: Partial<Chat> = {}) => {
        const at = now - ago;
        const id = crypto.randomUUID();
        chats.push({
            id,
            cwd,
            title,
            config: seedConfig(),
            archived: false,
            createdAt: at,
            lastMessageAt: at,
            ...extra
        });
        return id;
    };
    const DAY = 24 * HOUR;
    const harness = (id: HarnessId): Partial<Chat> => ({ config: seedConfig(id) });
    const vespcode = "C:\\dev\\vespcode";
    const website = "C:\\dev\\website";
    const api = "C:\\dev\\api-server";

    // vespcode: every kind of row, and enough of them for "Show more".
    chat(vespcode, "Sidebar chat list", 0.2 * HOUR);
    chat(vespcode, "Fix the resize handle", 5 * HOUR, { pinnedAt: now - HOUR });
    chat(vespcode, "Release checklist", 9 * DAY, { pinnedAt: now - 2 * HOUR, ...harness("codex") });
    const orchestrator = chat(vespcode, "Split the settings schema", 0.5 * HOUR);
    const child = chat(vespcode, "Migrate the theme settings", 0.4 * HOUR, { parentChatId: orchestrator });
    chat(vespcode, "Update the keybinding docs", 0.45 * HOUR, { parentChatId: orchestrator, ...harness("codex") });
    const waiting = chat(vespcode, "Collapse the sidebar", HOUR);
    chat(vespcode, undefined, 26 * HOUR);
    chat(vespcode, "Terminal tab titles on Windows", 2 * DAY, {
        ...harness("antigravity"),
        worktree: {
            root: "~/.vespcode/worktrees/a1b2c3d4/vespcode",
            path: "~/.vespcode/worktrees/a1b2c3d4/vespcode",
            branch: "vespcode/terminal-tab-titles",
            base: "main"
        }
    });
    chat(vespcode, "A much longer chat title that has to be cut off somewhere in the row", 3 * DAY);
    chat(vespcode, "Updater retry on flaky networks", 5 * DAY, harness("codex"));
    chat(vespcode, "Toast stacking order", 12 * DAY);
    const buried = chat(vespcode, "Font fallback for CJK", 40 * DAY);

    // website: one chat that replies while another is open.
    const replying = chat(website, "Landing page copy", 3 * DAY);
    chat(website, "Pricing table", 6 * DAY, harness("antigravity"));
    chat(website, "Old experiment", 20 * DAY, { archived: true });
    chat(website, "Blog engine spike", 70 * DAY, { archived: true, ...harness("codex") });

    if (devCompact) seedCompaction(devCompact, vespcode);

    // api-server: nothing going on.
    chat(api, "Rate limiter", 4 * DAY, harness("codex"));
    chat(api, "Move to SQLite", 400 * DAY);

    // Their live states, once the scripts below exist: a turn held mid-run
    // (Stop ends it), one waiting on a question, and two that finish on
    // their own, so they turn unread unless they're the open chat.
    window.setTimeout(() => {
        for (const id of [child, buried]) {
            start(id, "Keep going until it's done.", []);
            window.setTimeout(() => {
                window.clearInterval(timers.get(id));
                timers.delete(id);
            }, 400);
        }
        start(waiting, "Ask me a question first.", []);
        start(replying, "Tighten the hero copy.", []);
        start(orchestrator, "Split the schema and hand the parts out.", []);
    }, 0);
}

/** Ticks a compaction takes; `?compact=running`'s never ends. */
const COMPACTION_TICKS = devCompact === "running" ? Infinity : 45;

/** What Claude says fills a context window besides the conversation. */
function devBreakdown(window: number): ContextBreakdown {
    return {
        start: [
            { name: "System prompt", tokens: 4_266 },
            { name: "System tools", tokens: 25_909 },
            { name: "Memory files", tokens: 3_583 },
            { name: "Skills", tokens: 6_453 }
        ],
        autoCompactAt: window - 33_000
    };
}

/**
 * `?compact=`'s chat, pinned to the top: a big Claude chat with a short
 * transcript, as full and as long idle as the state asks.
 */
function seedCompaction(state: DevCompact, cwd: string) {
    const MINUTE = 60_000;
    const now = Date.now();
    const busy = 4 * MINUTE;
    const idle: Record<DevCompact, number> = {
        // Past the prompt cache.
        stale: 2.4 * HOUR,
        // About to reach where the idle runtime compacts.
        soon: PROMPT_CACHE_TTL_MS - COMPACT_BEFORE_EXPIRY_MS - DEV_COMPACT_SOON_MS,
        auto: busy,
        full: busy,
        running: busy,
        failed: busy
    };
    const tokens: Record<DevCompact, number> = {
        stale: 412_000,
        soon: 356_000,
        // The flag's auto-compact window is 300k: it compacts near 267k.
        auto: 241_000,
        full: 947_000,
        running: 388_000,
        failed: 388_000
    };
    const id = "dev-compaction";
    const at = now - idle[state];
    chats.push({
        id,
        cwd,
        title: `Compaction · ${state}`,
        config: seedConfig(),
        archived: false,
        pinnedAt: now,
        createdAt: at - 3 * HOUR,
        lastMessageAt: at,
        sessionId: "dev-session",
        context: { tokens: tokens[state], window: 1_000_000, breakdown: devBreakdown(1_000_000) }
    });
    messages.set(id, [
        {
            id: `${id}-prompt`,
            role: "user",
            parts: [{ kind: "text", id: "t0", text: "Port the idle compaction feature over from main." }],
            createdAt: at - 12 * MINUTE
        },
        {
            id: `${id}-reply`,
            role: "assistant",
            parts: [
                { kind: "text", id: "t0", text: "Reading how main does it first." },
                { kind: "compaction", id: "c0", status: "completed", auto: true, beforeTokens: 268_000, afterTokens: 31_000 },
                {
                    kind: "text",
                    id: "t1",
                    text: "Ported: the setting, the notice over the composer and the context card. This chat is posing as one of the states of `?compact=`."
                }
            ],
            createdAt: at - 12 * MINUTE,
            status: "complete",
            durationMs: 12 * MINUTE
        }
    ]);
    sessions.set(id, { ...sessionOf(id), commands: DEV_COMMANDS });
    // These two show a compaction under way as soon as the chat is opened.
    if (state === "running" || state === "failed") window.setTimeout(() => start(id, "/compact", []), 0);
}

seed();

const emitChats = (update: ChatsUpdate) => chatSinks.forEach((sink) => sink(update));
const emitMessages = (chatId: string, update: MessagesUpdate) =>
    messageSinks.get(chatId)?.forEach((sink) => sink(update));

function setCheckpoints(chatId: string, next: TurnCheckpoint[]) {
    checkpoints.set(chatId, next);
    emitMessages(chatId, { kind: "checkpoints", checkpoints: next });
}

function chatOf(chatId: string): Chat {
    const chat = chats.find((c) => c.id === chatId);
    if (!chat) throw new Error(`no chat ${chatId}`);
    return chat;
}

function save(chat: Chat): Chat {
    chats.splice(chats.findIndex((c) => c.id === chat.id), 1, chat);
    emitChats({ kind: "upsert", chat });
    return chat;
}

function sessionOf(chatId: string): Session {
    return sessions.get(chatId) ?? { chatId, working: false, asking: false, queued: [], held: false, tasks: [], commands: [], secrets: [] };
}

function setSession(chatId: string, patch: Partial<Session>) {
    const session = { ...sessionOf(chatId), ...patch };
    sessions.set(chatId, session);
    emitChats({ kind: "session", session });
}

/** Words of `text` as deltas of `type`, a word a tick. */
const words = (type: "textDelta" | "reasoningDelta", text: string): AgentEvent[] =>
    text.split(/(?<=\s)/).map((word) => ({ type, text: word }));

type Call = Extract<AgentEvent, { type: "toolCall" }>["call"];
const call = (id: string, call: Call): AgentEvent => ({ type: "toolCall", id, call });
const result = (id: string, output?: string, isError = false): AgentEvent => ({ type: "toolResult", id, isError, output });
const ask = (requestId: string, request: InputRequest): AgentEvent => ({ type: "inputRequested", requestId, request });

/**
 * A scripted turn: a thought, a run of tool calls (reads, edits, a command),
 * a subagent, then a reply with links and the prompt echoed. Asking for a
 * plan, a question, a secret or (outside full access) a command waits on it.
 */
function script(prompt: string, chat: Chat): Step[] {
    const { config, context } = chat;
    const lower = prompt.toLowerCase();
    if (/\btools\b/.test(lower)) return toolsScript(chat);
    if (lower.startsWith("/compact")) {
        const running: AgentEvent = { type: "compaction", status: "running", auto: false };
        if (devCompact === "failed") {
            return [running, { type: "compaction", status: "failed", auto: false, error: "the summary didn't fit the context window" }];
        }
        const before = context?.tokens ?? 84_000;
        const after = Math.max(Math.round((before * 0.08) / 1000) * 1000, 12_000);
        return [
            running,
            { type: "compaction", status: "completed", auto: false, beforeTokens: before, afterTokens: after },
            { type: "contextUsage", tokens: after }
        ];
    }
    if (config.plan) {
        return [
            ...words("reasoningDelta", "**Planning**\n\nPlan mode: exploring first. "),
            call("p1", { kind: "readFile", path: "src/App.tsx" }),
            result("p1", "     1→export function App() {}\n"),
            ask("plan", {
                kind: "plan",
                plan: `## Plan\n\n1. Read \`src/App.tsx\` and the layout.\n2. ${prompt}\n3. Run \`bun run lint\` and \`bun run build\`.`
            }),
            ...words("textDelta", "Implementing the approved plan now.")
        ];
    }
    const events: AgentEvent[] = [
        ...words("reasoningDelta", "**Looking around**\n\nNo backend under `bun run dev`, so this turn is scripted. "),
        {
            type: "contextUsage",
            tokens: (context?.tokens ?? 44_000) + 4_000,
            window: context?.window ?? 200_000,
            breakdown: devBreakdown(context?.window ?? 200_000)
        },
        call("r1", { kind: "readFile", path: "src/main.tsx" }),
        result("r1", '     1→import { createRoot } from "react-dom/client";\n     2→import { App } from "./App";\n')
    ];
    const everything = lower.includes("everything");
    if (everything || lower.includes("question") || lower.includes("ask")) {
        events.push(
            ask("q", {
                kind: "questions",
                questions: [
                    {
                        id: "q0",
                        header: "Approach",
                        question: "Which way should the sidebar collapse?",
                        options: [
                            { label: "To icons", description: "Keep a 48px rail with project icons" },
                            { label: "Fully", description: "Hide it; a button brings it back" }
                        ],
                        multiSelect: false
                    },
                    {
                        id: "q1",
                        header: "Extras",
                        question: "Anything else to include?",
                        options: [{ label: "Animation" }, { label: "Keyboard shortcut" }, { label: "Remember state" }],
                        multiSelect: true
                    }
                ]
            })
        );
    }
    // Asking for todos keeps a list as the turn goes; "unfinished" ends before it's done.
    const steps = ["Read the sidebar and what mounts it", "Add the collapse action", "Remember it across launches", "Run lint and build"];
    const todo = (id: string, at: number) => {
        const status = (i: number) => (i < at ? "completed" : i === at ? "inProgress" : "pending");
        const items = steps.map((text, i) => ({ text, status: status(i) }) as const);
        return [call(id, { kind: "todo", items }), result(id, "Updated.")];
    };
    const todos = everything || lower.includes("todo");
    if (todos) events.push(...todo("td0", 0), ...words("reasoningDelta", "Starting with what's there. "), ...todo("td1", 1));
    if (everything || lower.includes("secret")) {
        events.push(
            call("k1", {
                kind: "mcp",
                server: "vespcode",
                tool: "request_secret",
                input: {
                    label: "Tailscale auth key",
                    reason: "To join the build machine to your tailnet. Make a reusable key at https://login.tailscale.com/admin/settings/keys.",
                    placeholder: "tskey-auth-…"
                }
            })
        );
    }
    if (everything) {
        const push = { kind: "exec", command: "bunx drizzle-kit push --config drizzle.staging.ts --strict" } as const;
        events.push(
            ask("x0", { kind: "approval", title: "Run command", call: push, reason: "Publishes the migration to the staging database." })
        );
    }
    events.push(
        call("e1", { kind: "editFile", path: "src/App.tsx", oldString: "const a = 1;\n", newString: "const a = 2;\nconst b = 3;\n" }),
        result("e1", "ok"),
        call("s1", { kind: "subagent", description: "Scan the styles", agent: "Explore", prompt: "Find every use of --accent." }),
        { type: "subagent", parentToolId: "s1", event: { type: "textDelta", text: "Looking through `src/index.css`.\n\n" } },
        { type: "subagent", parentToolId: "s1", event: call("s1r", { kind: "search", pattern: "--accent", path: "src" }) },
        { type: "subagent", parentToolId: "s1", event: result("s1r", "src/index.css:12\nsrc/ui/Button.tsx:40") },
        { type: "subagent", parentToolId: "s1", event: { type: "textDelta", text: "Two uses: the theme and the button." } },
        { type: "subagent", parentToolId: "s1", event: { type: "done", status: "completed" } },
        result("s1", "Two uses: the theme and the button.")
    );
    if (config.access !== "full-access") {
        events.push(
            call("x1", { kind: "exec", command: "bun run lint" }),
            ask("x1", { kind: "approval", title: "Run command", call: { kind: "exec", command: "bun run lint" }, toolCallId: "x1", reason: "Check the change" })
        );
    } else {
        events.push(call("x1", { kind: "exec", command: "bun run lint" }));
    }
    events.push(
        result("x1", "Found 0 warnings and 0 errors.\nFinished in 52ms on 64 files.")
    );
    if (todos) {
        events.push(...todo("td2", 2));
        if (!lower.includes("unfinished")) events.push(...todo("td3", 3), ...todo("td4", 4));
    }
    // Asking for subagents starts a few at once: one fails, the rest finish in turn.
    if (lower.includes("subagents")) {
        const tasks = ["Map the store", "Review the terminal", "Find unused settings", "Audit the keybindings", "Check the migration", "Trace the checkpoints"];
        const say = (i: number, text: string): AgentEvent[] =>
            words("textDelta", text).map((event) => ({ type: "subagent", parentToolId: `m${i}`, event }));
        const end = (i: number): AgentEvent[] => {
            const failed = i === 2;
            return [
                { type: "subagent", parentToolId: `m${i}`, event: { type: "done", status: failed ? "errored" : "completed" } },
                result(`m${i}`, failed ? "Rate limited" : `Finished: ${tasks[i]!.toLowerCase()}.`, failed)
            ];
        };
        events.push(
            ...tasks.map((description, i) => call(`m${i}`, { kind: "subagent", description, agent: "Explore", prompt: `${description} and report back.` })),
            ...tasks.flatMap((_, i) => say(i, "Reading the files it needs, then following what calls them. ")),
            ...tasks.flatMap((task, i) => [...say(i, `Almost done with this one: ${task.toLowerCase()}.`), ...end(i)])
        );
    }
    // Asking for background work leaves a shell and an agent running past the turn.
    if (lower.includes("background")) {
        events.push(
            call("b1", { kind: "exec", command: "bun run dev --port 5173" }),
            result("b1", "Running in the background."),
            call("b2", { kind: "subagent", description: "Watch the build", agent: "general-purpose", prompt: "Watch the dev build and report errors." }),
            { type: "subagent", parentToolId: "b2", event: { type: "textDelta", text: "Watching the build output for errors." } },
            result("b2", "Async agent launched."),
            {
                type: "backgroundTasks",
                tasks: [
                    { id: "t1", kind: "shell", description: "Dev server", toolCallId: "b1" },
                    { id: "t2", kind: "agent", description: "Watch the build", toolCallId: "b2", agentType: "general-purpose" }
                ]
            }
        );
    }
    events.push(
        ...words(
            "textDelta",
            `Done. I touched \`src/App.tsx\` and [the styles](src/index.css:1); see [the docs](https://react.dev).\n\n> ${prompt}`
        ),
        { type: "usage", inputTokens: 1200, outputTokens: 300 }
    );
    return events;
}

/**
 * A prompt with "tools" in it: one turn making every kind of call the
 * transcript draws, each the way it folds and fails, with no questions asked.
 */
function toolsScript(chat: Chat): Step[] {
    const sep = chat.cwd.includes("\\") ? "\\" : "/";
    const at = (rel: string) => `${chat.cwd.replace(/[\\/]+$/, "")}${sep}${rel.replace(/\//g, sep)}`;
    const numbered = (from: number, lines: string[]) =>
        lines.map((line, i) => `${String(from + i).padStart(6)}→${line}`).join("\n");
    const ran = (id: string, c: Call, output?: string, isError = false): Step[] => [call(id, c), result(id, output, isError)];
    const slow = (ticks: number): Step => ({ type: "pause", ticks });
    const think = (text: string) => words("reasoningDelta", text);
    const say = (text: string) => words("textDelta", text);
    const DENIED = "The user doesn't want to proceed with this tool use. The tool use was rejected.";
    const steps = ["Look around", "Change the files", "Check the change"];
    const todo = (id: string, done: number) =>
        ran(id, {
            kind: "todo",
            items: steps.map((text, i) => ({ text, status: i < done ? "completed" : i === done ? "inProgress" : "pending" }) as const)
        }, "Updated.");

    return [
        ...think("**Planning the tour**\n\nEvery kind of call, once, so each line and body can be checked. "),
        ...todo("td0", 0),

        // Explored: reads, searches, a listing and the web back to back fold into one line.
        ...ran("r1", { kind: "readFile", path: at("src/main.tsx") }, numbered(1, [
            'import { createRoot } from "react-dom/client";',
            'import { App } from "./App";',
            "",
            'createRoot(document.getElementById("root")!).render(<App />);'
        ])),
        ...ran("r2", { kind: "readFile", path: at("src/features/chat/transcript/ToolGroup.tsx"), offset: 82, limit: 4 }, numbered(82, [
            "export function ToolGroup({ items, streaming }) {",
            "    return (",
            '        <div className="flex flex-col">',
            "            {withExplored(items).map((item) =>"
        ])),
        ...ran("g1", { kind: "search", pattern: "useCopy", path: chat.cwd }, [
            `${at("src/lib/clipboard.ts")}:12:export function useCopy() {`,
            `${at("src/features/chat/transcript/ToolGroup.tsx")}:208:    const [copied, copy] = useCopy();`,
            `${at("src/features/chat/transcript/ToolGroup.tsx")}-209-    return (`,
            `${at("src/features/chat/transcript/ReplyAction.tsx")}:9:    const [copied, copy] = useCopy();`
        ].join("\n")),
        ...ran("g2", { kind: "search", pattern: "openFileTab", path: at("src") }, [
            "Found 3 files",
            at("src/features/editor/open.ts"),
            at("src/features/chat/transcript/ToolGroup.tsx"),
            at("src/features/chat/transcript/SearchResults.tsx")
        ].join("\n")),
        ...ran("l1", { kind: "glob", pattern: "src/features/chat/**/*.tsx" }, [
            at("src/features/chat/ChatView.tsx"),
            at("src/features/chat/transcript/ToolGroup.tsx"),
            at("src/features/chat/transcript/SearchResults.tsx"),
            at("src/features/chat/transcript/Subagent.tsx")
        ].join("\n")),
        ...ran("w1", { kind: "webFetch", url: "https://react.dev/reference/react/use", prompt: "How does use() read context?" },
            "use() reads a context like useContext, but may be called in conditionals and loops."),
        ...ran("w2", { kind: "webSearch", query: "base ui collapsible panel height transition" },
            "1. Collapsible – Base UI\nhttps://base-ui.com/react/components/collapsible"),

        // A search that came back empty, alone.
        ...ran("g3", { kind: "search", pattern: "TODO\\(vespcode\\)" }, "No matches found"),
        ...think("Found what I need. "),
        ...todo("td1", 1),

        // Edits: a run (an edit and a new file), then one that failed.
        ...ran("e1", {
            kind: "editFile",
            path: at("src/features/chat/transcript/line.ts"),
            oldString: 'export const lineBodyClassName = "pl-6";\n',
            newString: '/** Past the icon and its gap. */\nexport const lineBodyClassName = "pl-6";\n'
        }, "ok"),
        ...ran("e2", {
            kind: "writeFile",
            path: at("src/features/chat/transcript/Explored.tsx"),
            content: 'import { BinocularsIcon } from "@phosphor-icons/react";\n\nexport function Explored() {\n    return <BinocularsIcon />;\n}\n'
        }, "File created."),
        ...ran("e3", { kind: "editFile", path: at("src/App.tsx"), oldString: "const missing = 1;", newString: "const missing = 2;" },
            "String to replace not found in file.", true),
        ...todo("td2", 2),

        // Commands: described and slow, toned output, a failure, a denial, a repeat.
        call("x1", { kind: "exec", command: `cd ${chat.cwd} && bun test src/features/chat`, description: "Run the transcript tests" }),
        slow(110),
        result("x1", "bun test v1.2.0\n\nsrc/features/chat/tools.test.ts:\n✓ folds runs [0.4ms]\n✓ parses search output [0.2ms]\n✗ highlights matches [1.1ms]\n\n 2 pass\n 1 fail\nRan 3 tests across 1 file. [48ms]"),
        ...ran("x2", { kind: "exec", command: "cargo build -p vespcode-engine" },
            "Exit code 101\n   Compiling vespcode-engine v0.3.0\nerror[E0308]: mismatched types\n  --> crates/engine/src/warm.rs:41:9\nerror: could not compile `vespcode-engine`", true),
        ...ran("x3", { kind: "exec", command: "git push --force" }, DENIED, true),
        ...ran("x4", { kind: "exec", command: "git status --short" }, " M src/App.tsx"),
        ...ran("x5", { kind: "exec", command: "git status --short" }, " M src/App.tsx"),

        // The rest: MCP, VespCode's own tools, a skill, a task's output, a subagent.
        ...ran("m1", { kind: "mcp", server: "github", tool: "search_issues", input: { query: "repo:vespcode-app/vespcode is:open label:ui" } },
            '{"total_count": 2, "items": [{"number": 41, "title": "Tool lines wrap on narrow panes"}]}'),
        ...ran("m2", { kind: "mcp", server: "claude_ai_Gmail", tool: "search_threads", input: { q: "release notes" } }, "[]"),
        ...ran("v1", { kind: "mcp", server: "vespcode", tool: "browser_navigate", input: { url: "http://localhost:5173" } },
            '{"did": "Went to localhost:5173"}'),
        ...ran("v2", { kind: "mcp", server: "vespcode", tool: "browser_click", input: { target: "e12" } },
            '{"did": "Clicked button “Send”"}'),
        ...ran("v3", { kind: "mcp", server: "vespcode", tool: "list_chats", input: {} }, "[]"),
        ...ran("u1", { kind: "unknown", name: "Skill", input: { skill: "simplify", args: "src/features/chat" } }, "Loaded."),
        ...ran("u2", { kind: "unknown", name: "TaskOutput", input: { task_id: "b7k2" } }, "  VITE v8.0.0  ready in 312 ms"),
        ...ran("u3", { kind: "unknown", name: "NotebookRead", input: { notebook_path: at("notes/explore.ipynb") } }, "3 cells"),
        call("s1", { kind: "subagent", description: "Check the other panes", agent: "Explore", prompt: "Find where panes size their content." }),
        { type: "subagent", parentToolId: "s1", event: { type: "textDelta", text: "Looking at `ChatPanes.tsx`.\n\n" } },
        { type: "subagent", parentToolId: "s1", event: call("s1r", { kind: "readFile", path: at("src/features/chat/ChatPanes.tsx") }) },
        { type: "subagent", parentToolId: "s1", event: result("s1r", numbered(1, ["export function ChatPanes() {}"])) },
        slow(30),
        { type: "subagent", parentToolId: "s1", event: { type: "textDelta", text: "Panes size by container queries." } },
        { type: "subagent", parentToolId: "s1", event: { type: "done", status: "completed" } },
        result("s1", "Panes size by container queries (`@lg/pane:`)."),
        ...todo("td3", 3),

        ...say("That's every kind of call: reads, searches, a listing and the web folded into **Explored**, edits, a failed edit, commands (slow, failing, denied, repeated), MCP and VespCode's own tools, a skill, a task's output and a subagent."),
        { type: "usage", inputTokens: 1200, outputTokens: 300 }
    ];
}

/** Applies `event` to the chat's streaming reply and passes it on. */
function feed(chatId: string, replyId: string, event: AgentEvent) {
    if (event.type === "contextUsage") {
        const chat = chatOf(chatId);
        const context = chat.context ?? {};
        save({
            ...chat,
            context: {
                tokens: event.tokens ?? context.tokens,
                window: event.window ?? context.window,
                breakdown: event.breakdown ?? context.breakdown
            }
        });
        return;
    }
    if (event.type === "backgroundTasks") {
        setSession(chatId, { tasks: event.tasks });
        return;
    }
    const list = messages.get(chatId) ?? [];
    const reply = list.find((m) => m.id === replyId);
    if (!reply) return;
    reply.parts = stampEvent(foldEvent(reply.parts, event), event, Date.now());
    emitMessages(chatId, { kind: "events", messageId: replyId, events: [event] });
    if (event.type !== "done") return;
    reply.status = event.status === "interrupted" ? "aborted" : "complete";
    reply.durationMs = Date.now() - reply.createdAt;
    emitMessages(chatId, { kind: "upsert", message: { ...reply } });
}

/** The secret a `request_secret` call asks for. */
function secretOf(event: Step): SecretRequest | undefined {
    if (event.type !== "toolCall" || event.call.kind !== "mcp" || event.call.tool !== "request_secret") return undefined;
    return { id: event.id, ...(event.call.input as { label: string; reason: string; placeholder?: string }) };
}

/** Plays the chat's script a tick at a time until it ends or asks something. */
function play(chatId: string) {
    const turn = scripts.get(chatId);
    if (!turn || timers.has(chatId)) return;
    timers.set(
        chatId,
        window.setInterval(() => {
            // A compaction takes a moment.
            if (turn.hold) return void turn.hold--;
            const event = turn.events.shift();
            if (!event) return finish(chatId, "completed");
            if (event.type === "pause") return void (turn.hold = event.ticks);
            feed(chatId, turn.reply, event);
            if (event.type === "compaction" && event.status === "running") turn.hold = COMPACTION_TICKS;
            if (event.type === "inputRequested") {
                turn.waiting.push(event.requestId);
                setSession(chatId, { asking: true });
            }
            const secret = secretOf(event);
            if (secret) {
                turn.waiting.push(secret.id);
                setSession(chatId, { secrets: [...sessionOf(chatId).secrets, secret] });
            }
            // What's asked together waits together.
            const following = turn.events[0];
            const more = following && (following.type === "inputRequested" || secretOf(following));
            if (turn.waiting.length && !more) {
                window.clearInterval(timers.get(chatId));
                timers.delete(chatId);
            }
        }, 40)
    );
}

function finish(chatId: string, status: "completed" | "interrupted") {
    const timer = timers.get(chatId);
    if (timer !== undefined) window.clearInterval(timer);
    timers.delete(chatId);
    const turn = scripts.get(chatId);
    if (!turn) return;
    scripts.delete(chatId);
    feed(chatId, turn.reply, { type: "done", status });
    // Every scripted turn made the same edits (the fake patch in `git/api.ts`).
    const list = messages.get(chatId) ?? [];
    const prompt = list[list.findIndex((m) => m.id === turn.reply) - 1];
    const made = { messageId: turn.reply, promptId: prompt?.id, files: 3, additions: 6, deletions: 4, undone: false };
    unrestored.delete(chatId);
    setCheckpoints(chatId, [...(checkpoints.get(chatId) ?? []), made]);
    // As the store does: a turn's end is its chat's latest activity.
    save({ ...chatOf(chatId), lastMessageAt: Date.now() });
    emitChats({ kind: "turnEnded", chatId, status });
    const session = sessionOf(chatId);
    const held = session.held && status === "interrupted";
    setSession(chatId, { working: false, asking: false, held, secrets: [] });
    const [next, ...rest] = session.queued;
    if (next && !held) {
        setSession(chatId, { queued: rest });
        start(chatId, next.prompt, next.attachments ?? []);
    }
}

function start(chatId: string, prompt: string, attachments: Attachment[]) {
    const now = Date.now();
    const chat = save({ ...chatOf(chatId), lastMessageAt: now, archived: false });
    const user: Message = {
        id: crypto.randomUUID(),
        role: "user",
        parts: [{ kind: "text", id: "t0", text: prompt }],
        attachments,
        createdAt: now
    };
    const reply: Message = { id: crypto.randomUUID(), role: "assistant", parts: [], createdAt: now, status: "streaming" };
    const list = messages.get(chatId) ?? [];
    list.push(user, reply);
    messages.set(chatId, list);
    emitMessages(chatId, { kind: "upsert", message: { ...user } });
    emitMessages(chatId, { kind: "upsert", message: { ...reply } });
    setSession(chatId, { working: true, commands: DEV_COMMANDS });
    // The title run, played by the prompt's first words in Title Case.
    if (!chat.title) {
        window.setTimeout(() => {
            const chat = chats.find((c) => c.id === chatId);
            if (!chat || chat.title) return;
            const words = prompt.split(/\s+/).filter(Boolean).slice(0, 4);
            const title = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
            save({ ...chat, title });
        }, 700);
    }
    scripts.set(chatId, { reply: reply.id, events: script(prompt, chat), waiting: [] });
    play(chatId);
}

/**
 * A handoff (or fork) from `source` to `to` without a summary: it's marked
 * failed at once, so prompts go with the latest messages.
 */
function unsummarized(
    source: Chat,
    to: ChatConfig,
    where: Pick<Handoff, "fromChatId" | "afterMessageId">
): Handoff {
    return {
        id: crypto.randomUUID(),
        ...where,
        fromTitle: source.title,
        fromHarness: source.config.harness ?? "claude",
        fromModel: source.config.model,
        toHarness: to.harness ?? "claude",
        toModel: to.model,
        status: "failed",
        delivered: false,
        createdAt: Date.now()
    };
}

export const dev = {
    create(cwd: string, config: ChatConfig): Chat {
        const chat: Chat = { id: crypto.randomUUID(), cwd, config, archived: false, createdAt: Date.now() };
        chats.unshift(chat);
        emitChats({ kind: "upsert", chat });
        return chat;
    },

    /** A made-up worktree, its steps played out over a couple of seconds. */
    async createInWorktree(
        cwd: string,
        config: ChatConfig,
        worktree: NewWorktree,
        onProgress?: (step: WorktreeStep) => void
    ): Promise<Chat> {
        const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
        const words = (worktree.hint ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
        const branch = `vespcode/${words.slice(0, 5).join("-") || "chat"}`;
        onProgress?.({ step: "naming" });
        await wait(900);
        onProgress?.({ step: "checkingOut", branch });
        await wait(1200);
        const root = `~/.vespcode/worktrees/a1b2c3d4/${baseName(cwd) || "repo"}`;
        const chat = this.create(cwd, config);
        return save({ ...chat, worktree: { root, path: root, branch, base: worktree.base ?? "main" } });
    },

    handoff(chatId: string, config: ChatConfig, mode: HandoffMode): Chat {
        const source = chatOf(chatId);
        const handoff = unsummarized(source, config, {
            fromChatId: mode === "newChat" ? source.id : undefined,
            afterMessageId: mode === "sameChat" ? messages.get(chatId)?.at(-1)?.id : undefined
        });
        if (mode === "sameChat") {
            return save({ ...source, config, handoffs: [...(source.handoffs ?? []), handoff] });
        }
        const chat = this.create(source.cwd, config);
        return save({ ...chat, title: source.title, worktree: source.worktree, handoffs: [handoff] });
    },

    fork(chatId: string, messageId: string): Chat {
        const source = chatOf(chatId);
        const all = messages.get(chatId) ?? [];
        const at = all.findIndex((m) => m.id === messageId);
        if (at < 0) throw new Error(`no message ${messageId}`);
        const copies = all.slice(0, at + 1).map((m) => ({ ...m, id: crypto.randomUUID() }));
        const chat = this.create(source.cwd, source.config);
        messages.set(chat.id, copies);
        const handoff = unsummarized(source, source.config, {
            fromChatId: source.id,
            afterMessageId: copies.at(-1)?.id
        });
        return save({
            ...chat,
            title: source.title,
            worktree: source.worktree,
            lastMessageAt: Date.now(),
            handoffs: [handoff]
        });
    },

    update(chatId: string, patch: Partial<Chat>): Chat {
        return save({ ...chatOf(chatId), ...patch });
    },

    remove(chatId: string) {
        finish(chatId, "interrupted");
        chats.splice(chats.findIndex((c) => c.id === chatId), 1);
        messages.delete(chatId);
        sessions.delete(chatId);
        emitChats({ kind: "removed", id: chatId });
    },

    send(chatId: string, prompt: string, attachments: Attachment[]) {
        if (sessionOf(chatId).working) {
            const queued = [...sessionOf(chatId).queued, { id: crypto.randomUUID(), prompt, attachments }];
            setSession(chatId, { queued });
            return;
        }
        start(chatId, prompt, attachments);
    },

    interrupt(chatId: string, takeBack: boolean): QueuedPrompt | null {
        if (!sessionOf(chatId).working) return null;
        setSession(chatId, { held: sessionOf(chatId).queued.length > 0 });
        const turn = scripts.get(chatId);
        const list = messages.get(chatId) ?? [];
        const at = list.findIndex((m) => m.id === turn?.reply);
        const [prompt, reply] = [list[at - 1], list[at]];
        const taken = takeBack && prompt && reply?.parts.every((p) => p.kind === "reasoning");
        finish(chatId, "interrupted");
        if (!taken) return null;
        messages.set(chatId, list.slice(0, at - 1));
        setCheckpoints(chatId, (checkpoints.get(chatId) ?? []).filter((c) => c.messageId !== reply.id));
        emitMessages(chatId, { kind: "removed", messageIds: [prompt.id, reply.id] });
        save({ ...chatOf(chatId), lastMessageAt: list[at - 2]?.createdAt });
        const text = prompt.parts[0];
        return { id: prompt.id, prompt: text?.kind === "text" ? text.text : "", attachments: prompt.attachments };
    },

    answer(chatId: string, requestId: string, response: InputResponse) {
        const turn = scripts.get(chatId);
        if (!turn?.waiting.includes(requestId)) return;
        turn.waiting = turn.waiting.filter((id) => id !== requestId);
        feed(chatId, turn.reply, { type: "inputResolved", requestId, response });
        const { secrets } = sessionOf(chatId);
        setSession(chatId, { asking: turn.waiting.some((id) => !secrets.some((s) => s.id === id)) });
        const refused =
            (response.kind === "approval" && response.decision === "deny") ||
            (response.kind === "plan" && !response.approve);
        if (response.kind === "plan" && response.approve) save({ ...chatOf(chatId), config: { ...chatOf(chatId).config, plan: false } });
        if (refused) {
            turn.events = words("textDelta", response.kind === "plan" ? "Keeping to the plan stage." : "Skipped that, as asked.");
        }
        if (!turn.waiting.length) play(chatId);
    },

    answerSecret(id: string, value: string | null) {
        for (const [chatId, turn] of scripts) {
            if (!turn.waiting.includes(id)) continue;
            turn.waiting = turn.waiting.filter((w) => w !== id);
            setSession(chatId, { secrets: sessionOf(chatId).secrets.filter((s) => s.id !== id) });
            const declined = value === null;
            feed(chatId, turn.reply, result(id, declined ? "The user declined to give it." : "{}", declined));
            if (!turn.waiting.length) play(chatId);
            return;
        }
    },

    stopTask(chatId: string, taskId: string) {
        setSession(chatId, { tasks: sessionOf(chatId).tasks.filter((t) => t.id !== taskId) });
    },

    cancelQueued(chatId: string, id: string) {
        const before = sessionOf(chatId).queued;
        const queued = before.filter((q) => q.id !== id);
        setSession(chatId, { queued, held: sessionOf(chatId).held && queued.length > 0 });
        return queued.length < before.length;
    },

    sendQueuedNow(chatId: string, id: string) {
        const session = sessionOf(chatId);
        const item = session.queued.find((q) => q.id === id);
        if (!item) return;
        setSession(chatId, { queued: [item, ...session.queued.filter((q) => q.id !== id)], held: false });
        if (session.working) finish(chatId, "interrupted");
        else {
            setSession(chatId, { queued: sessionOf(chatId).queued.slice(1) });
            start(chatId, item.prompt, item.attachments ?? []);
        }
    },

    reorderQueued(chatId: string, ids: string[]) {
        const rank = (id: string) => (ids.includes(id) ? ids.indexOf(id) : Infinity);
        setSession(chatId, { queued: [...sessionOf(chatId).queued].sort((a, b) => rank(a.id) - rank(b.id)) });
    },

    /** Marks the turns from prompt `promptId` on (else the latest) as undone, and those before as not. */
    restore(chatId: string, promptId?: string) {
        const list = checkpoints.get(chatId) ?? [];
        const at = promptId ? list.findIndex((c) => c.promptId === promptId) : list.length - 1;
        unrestored.set(chatId, list);
        setCheckpoints(chatId, list.map((c, i) => (i < at && !promptId ? c : { ...c, undone: i >= at })));
        return ["src/app.ts", "notes/todo.md", "old.txt"];
    },

    undoRestore(chatId: string) {
        const list = unrestored.get(chatId);
        if (!list) throw new Error("There's no checkpoint of this turn.");
        unrestored.delete(chatId);
        setCheckpoints(chatId, list);
        return ["src/app.ts", "notes/todo.md", "old.txt"];
    },

    commands: () => DEV_COMMANDS,

    saveAttachment(name: string, data: string): Attachment {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        const image = /\.(png|jpe?g|gif|webp)$/i.test(name);
        const mimeType = image ? `image/${name.split(".").pop()!.toLowerCase().replace("jpg", "jpeg")}` : "text/plain";
        const path = `C:\\Users\\dev\\.vespcode.dev\\attachments\\${crypto.randomUUID()}\\${name}`;
        urls.set(path, `data:${mimeType};base64,${data}`);
        return { path, name, mimeType, size: bytes.length };
    },

    attachmentUrl: (path: string) => urls.get(path) ?? "",

    watchChats(sink: Sink<ChatsUpdate>) {
        sink({ kind: "snapshot", chats: [...chats], sessions: [...sessions.values()] });
        chatSinks.add(sink);
        return () => void chatSinks.delete(sink);
    },

    watchMessages(chatId: string, sink: Sink<MessagesUpdate>) {
        sink({ kind: "snapshot", messages: (messages.get(chatId) ?? []).map((m) => ({ ...m })) });
        const kept = checkpoints.get(chatId);
        if (kept) sink({ kind: "checkpoints", checkpoints: kept });
        const sinks = messageSinks.get(chatId) ?? new Set();
        sinks.add(sink);
        messageSinks.set(chatId, sinks);
        return () => void sinks.delete(sink);
    }
};
