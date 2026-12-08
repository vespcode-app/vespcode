import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { EditorView } from "@codemirror/view";
import { PaperclipIcon } from "@phosphor-icons/react";
import type { Attachment, ChatConfig, SlashCommand } from "@/proto";
import { AttachmentChip, attachFile, isImage, useImageViewer } from "@/features/chats";
import { useChatPane } from "@/features/chats/pane";
import { harnessOf, ModelPicker, type PickerHandoff } from "@/features/models";
import { useSettingsStore, type BusySend } from "@/features/settings";
import { cn } from "@/lib/cn";
import { errorMessage } from "@/lib/errors";
import { useResizeObserver } from "@/lib/useResizeObserver";
import { Spinner, toast, Tooltip } from "@/ui";
import { pickerTriggerClassName } from "@/ui/chip";
import { AccessPicker } from "./AccessPicker";
import { carriesFiles } from "./files";
import { matchCommands, slashQuery, useCommands } from "./commands";
import { usePromptHistory } from "./history";
import { PromptField, type PromptFieldHandle } from "./PromptField";
import { MentionMenu } from "./MentionMenu";
import { useMentionMenu } from "./mentions";
import { SendButton, StopButton, type SendMode } from "./SendButton";
import { SlashMenu } from "./SlashMenu";
import { addDraftAttachments, composer, useComposerStore, useDraft, useDraftAttachments } from "./store";
import { usePromptSuggestion } from "./suggestion";
import { HINT_ROOM, SuggestionHint, SuggestionMeasure } from "./SuggestionHint";
import { useHighlight } from "./useHighlight";
import { TagFace } from "./TagChip";
import { tagPieces, type FoundTag } from "./tags";

/** How long the box takes to reflow between its one-row and two-row shapes. */
const MORPH_MS = 200;
/** The frame's height easing, so the field slides in step with the edge. */
const MORPH_EASING = "cubic-bezier(0.22,1,0.36,1)";
/** What sending while a turn runs is called, by `chat.busySend`. */
const BUSY_COPY: Record<BusySend, { placeholder: string; action: string; tooltip: string }> = {
    queue: { placeholder: "Queue a follow-up", action: "Queue", tooltip: "Sends when this turn ends" },
    "after-tool": {
        placeholder: "Steer the agent",
        action: "Steer",
        tooltip: "Sends once the running tool call finishes"
    },
    interrupt: { placeholder: "Stop and send a new prompt", action: "Stop and send", tooltip: "Stop the turn and send" }
};

/** What the chat view asks of its composer: files dropped anywhere on it. */
export type ComposerHandle = {
    /** Copies `files` and attaches them to the draft. */
    attach: (files: File[]) => Promise<void>;
};

/**
 * The prompt box: the field between attach on the left and, on the right,
 * the access mode, the model picker (reasoning and fast mode in it) and one
 * button that is Send while idle and Stop while a turn runs.
 *
 * While what is typed fits on one line the box is a single row, a capsule
 * with round buttons. Once it wouldn't — or holds a newline, or files are
 * attached — it turns into two rows, the field across the full width above
 * and the controls as a toolbar below, its corners (and the buttons', which
 * nest in them) tightening, and animates its height through the change. The
 * controls sit on the bottom row in both shapes and the box grows from its
 * top edge, so they stay put while the field slides between its two places.
 * Past that the field grows to twelve rows and scrolls.
 *
 * Enter sends, Shift+Enter breaks the line, Escape stops a running turn,
 * ↑/↓ in an empty field walk the prompts sent before. After a turn the
 * agent's guess at the next prompt stands in for the placeholder: Tab takes
 * it, Escape dismisses it. The text lives in the
 * composer store, one draft per chat, so it survives the box unmounting.
 *
 * Files dropped anywhere on the chat view are attached (`ref.attach`); the
 * view owns the drop and says when files are dragged over it (`dragging`).
 */
export function Composer({
    ref,
    dragging = false,
    chatId,
    cwd = "",
    config,
    onConfigChange,
    handoff,
    busy = false,
    onSend,
    onStop,
    placeholder,
    className
}: {
    ref?: Ref<ComposerHandle>;
    /** Files are dragged over the chat view: the box lights up as where they'll go. */
    dragging?: boolean;
    /** Whose draft the field holds; null is the new-chat view. */
    chatId: string | null;
    /** The folder the chat works in: where `/` looks for commands and `@` for files. */
    cwd?: string;
    config: ChatConfig;
    onConfigChange: (config: ChatConfig) => void;
    /** The chat can go to another model's agent: the model picker asks where. */
    handoff?: PickerHandoff;
    /** The agent is working on a turn: a prompt sent now is queued. */
    busy?: boolean;
    /** False keeps the draft: the prompt couldn't be sent. */
    onSend: (prompt: string, attachments: Attachment[]) => boolean | void;
    onStop?: () => void;
    placeholder?: string;
    className?: string;
}) {
    const busySend = useSettingsStore((s) => s.settings.chat.busySend);
    const busyCopy = BUSY_COPY[busySend];
    placeholder ??= busy ? busyCopy.placeholder : "Ask anything";
    const draft = useDraft(chatId);
    const setDraft = (text: string) => composer.setDraft(chatId, text);
    const attachments = useDraftAttachments(chatId);
    const viewer = useImageViewer(attachments);
    // The agent's guess at the next prompt, in place of the placeholder.
    const { suggestion, dismiss: dismissSuggestion } = usePromptSuggestion(chatId, {
        busy,
        empty: draft === "" && attachments.length === 0
    });
    const [uploading, setUploading] = useState(0);
    const fileInputRef = useRef<HTMLInputElement>(null);

    /** Copies `files` and attaches them to the draft. */
    const attach = async (files: File[]) => {
        if (files.length === 0) return;
        setUploading((n) => n + files.length);
        const added: Attachment[] = [];
        for (const file of files) {
            try {
                added.push(await attachFile(file));
            } catch (error) {
                toast.error({
                    title: `Couldn't attach ${file.name || "the file"}`,
                    description: errorMessage(error)
                });
            }
        }
        setUploading((n) => n - files.length);
        if (added.length) addDraftAttachments(chatId, added);
    };
    useImperativeHandle(ref, () => ({ attach }));
    const removeAttachment = (path: string) =>
        useComposerStore.getState().setAttachments(
            chatId,
            attachments.filter((a) => a.path !== path)
        );

    // `/` at the start lists the commands and skills.
    const commands = useCommands(chatId, harnessOf(config), cwd);
    const query = slashQuery(draft);
    const matches = query === undefined ? [] : matchCommands(commands, query);
    const [highlighted, setHighlighted] = useHighlight(query, matches.length);
    /** The draft the menu was closed at (Escape); it opens again once that changes. */
    const [dismissedAt, setDismissedAt] = useState<string>();
    const menuOpen = matches.length > 0 && dismissedAt !== draft;
    const pickCommand = (command: SlashCommand) => {
        // Skills go as `$name`, which every harness reads (Claude's as its `/name`).
        fill(`${command.kind === "skill" ? "$" : "/"}${command.name} `);
        setDismissedAt(undefined);
    };
    const focusToken = useComposerStore((s) => s.focusToken);
    const fieldRef = useRef<PromptFieldHandle>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const deckRef = useRef<HTMLDivElement>(null);
    const measureRef = useRef<HTMLSpanElement>(null);
    const controlsRef = useRef<HTMLDivElement>(null);
    /** Width the controls take from the field in the one-row shape. */
    const chromeRef = useRef(0);
    /**
     * Widest the deck has been while the controls overflowed the one-row
     * shape. At or below it the box stays two rows whatever is typed.
     */
    const crampedAtRef = useRef(0);
    /** Where the field's text was as the shape changed — what the slide starts from. */
    const slideFromRef = useRef<{ x: number; y: number } | null>(null);

    const [tall, setTall] = useState(false);
    const [morphing, setMorphing] = useState(false);
    const [width, setWidth] = useState(0);
    /** The controls' width: a Stop button, a longer model name. Re-measures the one row's room. */
    const [controlsWidth, setControlsWidth] = useState(0);
    /** The field's tags, so the one-row measure sizes them as drawn. */
    const [tags, setTags] = useState<FoundTag[]>([]);

    const rememberPrompt = usePromptHistory((s) => s.remember);
    /** The history entry ↑/↓ last put in the field, while browsing it. */
    const recallRef = useRef<{ index: number; text: string } | null>(null);
    useEffect(() => {
        recallRef.current = null;
    }, [chatId]);

    // `@` completes the folder's files and folders.
    const [caret, setCaret] = useState(0);
    const mention = useMentionMenu({
        draft,
        caret,
        cwd,
        complete: (text, at) => fieldRef.current?.setText(text, at)
    });

    /** Puts `text` in the field, the caret at its end. */
    const fill = (text: string) => fieldRef.current?.setText(text);

    // Runs on mount too, so a fresh chat view starts with the caret here;
    // of several side by side, the focused one's.
    const { focused } = useChatPane();
    const takeCaret = useEffectEvent(() => {
        if (focused) fieldRef.current?.focus("end");
    });
    useEffect(() => takeCaret(), [focusToken, chatId]);

    /**
     * Where the field's text begins, from the deck's bottom-left corner, as
     * laid out now. Measured from the bottom, where the frame anchors the
     * deck, so a slide tracks the frame's growing or shrinking top edge.
     */
    const fieldSlot = () => {
        const deck = deckRef.current;
        const field = fieldRef.current?.dom;
        if (!deck || !field) return null;
        return {
            x: field.offsetLeft + parseFloat(getComputedStyle(field).paddingLeft),
            y: field.offsetTop - deck.offsetHeight
        };
    };

    // Slides the field from where the last shape had it to where this one
    // does (FLIP), rather than letting it jump.
    useLayoutEffect(() => {
        const from = slideFromRef.current;
        slideFromRef.current = null;
        const field = fieldRef.current?.dom;
        const to = fieldSlot();
        if (!from || !field || !to) return;
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        field.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)` }, { transform: "none" }], {
            duration: MORPH_MS,
            easing: MORPH_EASING
        });
    }, [tall]);

    // What the controls leave the field on one row, and whether they fit
    // there at all — only measurable while in that shape, so it's remembered
    // from there, which also keeps the shapes from flipping back and forth at
    // the edge. Only the box's width or what's in the controls changes it.
    useLayoutEffect(() => {
        const deck = deckRef.current;
        const field = fieldRef.current?.dom;
        const controls = controlsRef.current;
        if (tall || !deck || !field || !controls) return;
        // Fractional widths: rounded `clientWidth`s can say the text fits
        // while it is already wrapping by a fraction of a pixel.
        const deckWidth = deck.getBoundingClientRect().width;
        // Everything but the field's text box, its padding included: the
        // two shapes pad the field differently, and reading the tall
        // one's padding here would let text a few pixels too wide for
        // one row flip the shape back and forth forever.
        const style = getComputedStyle(field);
        const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
        chromeRef.current = deckWidth - field.getBoundingClientRect().width + padding;
        // The picker spilling out of its column, or its label spilling
        // out of its button once the model name has truncated away.
        const buttons = controls.querySelectorAll(":scope > button");
        const overflowing =
            controls.scrollWidth > controls.clientWidth ||
            Array.from(buttons).some((button) => button.scrollWidth > button.clientWidth);
        if (overflowing) crampedAtRef.current = Math.max(crampedAtRef.current, deckWidth);
        // Or the model's name (or its effort) cut short: the one row only
        // holds them whole, so until the deck is wider by what they lack.
        let lacks = 0;
        for (const text of Array.from(controls.querySelectorAll(".truncate"))) {
            lacks += text.scrollWidth - text.clientWidth;
        }
        if (lacks > 0) crampedAtRef.current = Math.max(crampedAtRef.current, deckWidth + lacks - 1);
    }, [tall, width, controlsWidth, config]);

    // Decides the shape: the text (or the placeholder, while there's none)
    // is measured on one line in a hidden span and compared against the room
    // the one-row shape leaves the field.
    useLayoutEffect(() => {
        const deck = deckRef.current;
        const span = measureRef.current;
        if (!deck || !span) return;
        const deckWidth = deck.getBoundingClientRect().width;
        const next =
            attachments.length > 0 ||
            uploading > 0 ||
            deckWidth <= crampedAtRef.current ||
            draft.includes("\n") ||
            span.getBoundingClientRect().width > deckWidth - chromeRef.current;
        if (next !== tall) {
            slideFromRef.current = fieldSlot();
            setTall(next);
            setMorphing(true);
        }
    }, [tall, width, controlsWidth, config, draft, tags, suggestion, placeholder, attachments.length, uploading]);

    useEffect(() => {
        if (!morphing) return;
        const timer = window.setTimeout(() => setMorphing(false), MORPH_MS);
        return () => window.clearTimeout(timer);
    }, [morphing]);

    // The frame's height is set from the deck's so it has something to
    // transition between; the transition is only on while the shape changes,
    // so line-by-line growth stays instant. Written straight to the element:
    // the observer runs before paint, whereas a state update would clip the
    // new line for a frame. Width goes through state so resizing the window
    // re-runs the measuring against the new room.
    useResizeObserver(deckRef, (deck) => {
        const frame = frameRef.current;
        if (!frame) return;
        frame.style.height = `${deck.offsetHeight}px`;
        setWidth(deck.clientWidth);
    });
    useResizeObserver(controlsRef, (controls) => setControlsWidth(controls.clientWidth));

    const prompt = draft.trim();
    const canSend = (!!prompt || attachments.length > 0) && uploading === 0;
    // While a turn runs, Stop until something is typed; then Send queues it
    // and Stop moves beside it.
    const mode: SendMode = busy && onStop && !canSend ? "stop" : "send";
    const disabled = mode === "send" && !canSend;

    const submit = () => {
        if (mode === "stop") {
            onStop?.();
            return;
        }
        if (!canSend) return;
        if (onSend(prompt, attachments) !== false) {
            fill("");
            useComposerStore.getState().setAttachments(chatId, []);
            if (prompt) rememberPrompt(prompt);
            recallRef.current = null;
        }
    };

    /**
     * ↑ in an empty field brings back the last prompt sent, ↑ again older
     * ones, ↓ newer ones and then the empty field again — as long as the
     * recalled text is left as it is. In a multi-line one the caret first
     * moves line by line, as usual, until it's on the first (↑) or last (↓).
     */
    const recall = (event: KeyboardEvent, view: EditorView) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
        if (event.isComposing) return false;
        const { from: selectionStart, to: selectionEnd } = view.state.selection.main;
        if (selectionStart !== selectionEnd) return false;
        const current = recallRef.current;
        const browsing = current !== null && draft === current.text;
        if (!browsing && draft !== "") return false;
        const index = browsing ? current.index : -1;
        const entries = usePromptHistory.getState().entries;

        if (event.key === "ArrowUp") {
            if (draft.lastIndexOf("\n", selectionStart - 1) !== -1) return false;
            const next = index + 1;
            if (next >= entries.length) return browsing;
            recallRef.current = { index: next, text: entries[next]! };
            fill(entries[next]!);
            return true;
        }
        if (!browsing) return false;
        if (draft.indexOf("\n", selectionEnd) !== -1) return false;
        const next = index - 1;
        const text = next < 0 ? "" : entries[next]!;
        recallRef.current = next < 0 ? null : { index: next, text };
        fill(text);
        return true;
    };

    /** The command menu's keys, while it's open; true when one was taken. */
    const menuKey = (event: KeyboardEvent) => {
        if (!menuOpen || event.isComposing) return false;
        switch (event.key) {
            case "ArrowDown":
                setHighlighted((highlighted + 1) % matches.length);
                return true;
            case "ArrowUp":
                setHighlighted((highlighted - 1 + matches.length) % matches.length);
                return true;
            case "Tab":
            case "Enter": {
                if (event.shiftKey) return false;
                const command = matches[highlighted];
                // A full name typed already: Enter sends it as is.
                if (event.key === "Enter" && command?.name === query) return false;
                if (command) pickCommand(command);
                return true;
            }
            case "Escape":
                setDismissedAt(draft);
                event.stopPropagation();
                return true;
            default:
                return false;
        }
    };

    /** The field's keys, before its own; true when one was taken. */
    const onKeyDown = (event: KeyboardEvent, view: EditorView) => {
        if (mention.onKeyDown(event) || menuKey(event)) return true;
        if (suggestion !== null && !event.isComposing) {
            const bare = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
            if (event.key === "Tab" && bare) {
                fill(suggestion);
                return true;
            }
            if (event.key === "Escape") {
                dismissSuggestion();
                event.stopPropagation();
                return true;
            }
        }
        // Shift+Tab toggles plan mode, as in Claude Code.
        if (event.key === "Tab" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
            onConfigChange({ ...config, plan: !config.plan });
            return true;
        }
        if (recall(event, view)) return true;
        if (event.key !== "Enter" || event.shiftKey) return false;
        // Enter mid-composition is the IME accepting a candidate.
        if (event.isComposing) return false;
        // Enter never stops a turn; that takes the button or Escape. While a
        // turn runs it queues the prompt.
        if (canSend) submit();
        return true;
    };

    /** Pasted files (screenshots, copied files) are attached rather than typed. */
    const onPaste = (event: ClipboardEvent) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return false;
        event.preventDefault();
        void attach(files);
        return true;
    };

    return (
        <>
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                }}
                onKeyDown={(event) => {
                    if (event.key === "Escape" && busy && onStop) {
                        event.preventDefault();
                        onStop();
                    }
                }}
                onMouseDown={(event) => {
                    // A press on the box's padding or the deck's gaps puts the caret at the end.
                    const target = event.target;
                    if (target !== event.currentTarget && target !== frameRef.current && target !== deckRef.current) {
                        return;
                    }
                    event.preventDefault();
                    fieldRef.current?.focus("end");
                }}
                data-tall={tall || undefined}
                className={cn(
                    "@container/composer group/composer relative flex w-full flex-col gap-1.5 border bg-surface p-1.5",
                    // A capsule on one row, a rounded box on two; the controls'
                    // corners sit concentric inside it (its radius less the
                    // padding and border).
                    "[--composer-radius:23px] data-tall:[--composer-radius:14px] rounded-(--composer-radius)",
                    "[--picker-radius:calc(var(--composer-radius)-7px)]",
                    "transition-[background-color,border-color,border-radius] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                    dragging
                        ? // Opaque: the shelf is tucked under it.
                          "border-accent/60 bg-[color-mix(in_srgb,var(--color-accent)_4%,var(--color-surface))]"
                        : "border-border focus-within:border-muted/60",
                    className
                )}
            >
                {mention.open && <MentionMenu menu={mention} />}
                {menuOpen && (
                    <SlashMenu
                        commands={matches}
                        highlighted={highlighted}
                        onHighlight={setHighlighted}
                        onPick={pickCommand}
                    />
                )}
                {(attachments.length > 0 || uploading > 0) && (
                    <div className="flex flex-wrap items-end gap-1.5 px-1 pt-1">
                        {attachments.map((attachment) => (
                            <AttachmentChip
                                key={attachment.path}
                                attachment={attachment}
                                onRemove={() => removeAttachment(attachment.path)}
                                onOpen={isImage(attachment) ? () => viewer.open(attachment) : undefined}
                            />
                        ))}
                        {uploading > 0 && (
                            <span className="flex h-6 items-center gap-1.5 px-1.5 text-xs text-muted">
                                <Spinner label="Attaching" />
                                Attaching
                            </span>
                        )}
                    </div>
                )}
                <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    hidden
                    onChange={(event) => {
                        void attach(Array.from(event.currentTarget.files ?? []));
                        event.currentTarget.value = "";
                    }}
                />

                {/* Anchors the deck to its bottom, so while the height animates
                    it is the top row that is revealed or hidden and the controls,
                    on the bottom row in either shape, never move. */}
                <div
                    ref={frameRef}
                    data-morph={morphing || undefined}
                    className={cn(
                        "-m-1.5 box-content flex flex-col justify-end overflow-hidden p-1.5",
                        "transition-[height] duration-0 ease-[cubic-bezier(0.22,1,0.36,1)]",
                        "data-morph:duration-200 motion-reduce:transition-none"
                    )}
                >
                    <div
                        ref={deckRef}
                        // The field's column may not shrink below 8rem and the
                        // controls' may shrink to nothing, so a narrow box
                        // truncates the model name rather than the field — and
                        // once the rest no longer fits, `measure` goes two rows.
                        className="relative grid shrink-0 grid-cols-[auto_minmax(8rem,1fr)_minmax(0,auto)] items-end gap-x-1 group-data-tall/composer:gap-y-1"
                    >
                        <span
                            ref={measureRef}
                            aria-hidden="true"
                            className="invisible absolute text-sm leading-6 whitespace-pre"
                        >
                            {/* An empty field shows the placeholder, which has to
                                fit on the one row too. */}
                            {draft === ""
                                ? suggestion !== null
                                    ? <SuggestionMeasure suggestion={suggestion} />
                                    : placeholder
                                : tagPieces(draft, tags).map((piece, i) =>
                                      "tag" in piece ? <TagFace key={i} tag={piece.tag} /> : piece.text
                                  )}
                        </span>

                        {/* Left of the field on one row; the toolbar's start on two. */}
                        <div className="col-start-1 row-start-1 flex h-8 items-center gap-0.5 group-data-tall/composer:row-start-2">
                            <Tooltip>
                                <Tooltip.Trigger
                                    render={
                                        <button
                                            type="button"
                                            aria-label="Attach files"
                                            onClick={() => fileInputRef.current?.click()}
                                            className={cn(pickerTriggerClassName, "size-7 shrink-0 justify-center px-0")}
                                        >
                                            <PaperclipIcon className="size-4" />
                                        </button>
                                    }
                                />
                                <Tooltip.Content side="top">Attach files (or paste, or drop them here)</Tooltip.Content>
                            </Tooltip>
                        </div>

                        <PromptField
                            ref={fieldRef}
                            value={draft}
                            resetKey={chatId ?? ""}
                            onTags={setTags}
                            carriesFiles={carriesFiles}
                            placeholder={suggestion !== null ? suggestion + HINT_ROOM : placeholder}
                            onChange={(text) => {
                                setDraft(text);
                                if (dismissedAt !== undefined && text !== dismissedAt) setDismissedAt(undefined);
                            }}
                            onCaretChange={setCaret}
                            onKeyDown={onKeyDown}
                            onPaste={onPaste}
                            className={cn(
                                "col-start-2 row-start-1 block w-full min-w-0 px-2 text-sm leading-6 text-text",
                                // On two rows the text lines up with the paperclip under it.
                                "group-data-tall/composer:col-span-3 group-data-tall/composer:col-start-1 group-data-tall/composer:px-1.5",
                                suggestion !== null && "[&_.cm-placeholder]:text-transparent!"
                            )}
                        />

                        {suggestion !== null && (
                            <SuggestionHint
                                suggestion={suggestion}
                                onUse={() => {
                                    fill(suggestion);
                                    fieldRef.current?.focus();
                                }}
                            />
                        )}

                        {/* Right of the field on one row; the toolbar's end on two. On
                            one row nothing here truncates (`measure` goes two rows). */}
                        <div
                            ref={controlsRef}
                            className="col-start-3 row-start-1 flex h-8 min-w-0 items-center justify-end gap-0.5 group-data-tall/composer:col-span-2 group-data-tall/composer:col-start-2 group-data-tall/composer:row-start-2"
                        >
                            <AccessPicker config={config} onChange={onConfigChange} />
                            <ModelPicker config={config} onChange={onConfigChange} handoff={handoff} />
                            {busy && onStop && mode === "send" && <StopButton onStop={onStop} />}
                            <SendButton mode={mode} disabled={disabled} busyCopy={busy ? busyCopy : undefined} />
                        </div>
                    </div>
                </div>
            </form>
            {/* Outside the form: its key handler would catch the viewer's events. */}
            {viewer.viewer}
        </>
    );
}
