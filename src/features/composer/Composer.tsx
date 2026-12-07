import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { EditorView } from "@codemirror/view";
import { PaperclipIcon } from "@phosphor-icons/react";
import type { Attachment, ChatConfig, SlashCommand } from "@/proto";
import { AttachmentChip, attachFile, isImage, useImageViewer } from "@/features/chats";
import { useChatPane } from "@/features/chats/pane";
import { harnessOf, ModelPicker, type PickerHandoff } from "@/features/models";
import { useSettingsStore, type BusySend } from "@/features/settings";
import { cn } from "@/lib/cn";
import { errorMessage } from "@/lib/errors";
import { IconButton, Spinner, toast } from "@/ui";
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
import { HINT_ROOM, SuggestionHint } from "./SuggestionHint";
import { useHighlight } from "./useHighlight";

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
 * The prompt box: the field across the top, and a toolbar under it — attach
 * and access mode on the left; the model picker (reasoning and fast mode in
 * it) and one button that is Send while idle and Stop while a turn runs on
 * the right. The field grows to twelve rows, then scrolls.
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
                className={cn(
                    "@container/composer relative flex w-full flex-col rounded-[10px] border bg-surface",
                    "transition-colors duration-150",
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
                    <div className="flex flex-wrap items-end gap-1.5 px-2.5 pt-2.5">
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
                                <Spinner label="Attaching" className="size-3.5" />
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

                {/* The field, and the suggestion drawn over it in the same cell.
                    A press on the padding around it puts the caret at the end. */}
                <div
                    onMouseDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        event.preventDefault();
                        fieldRef.current?.focus("end");
                    }}
                    className="grid min-w-0 cursor-text px-3.5 pt-2"
                >
                    <PromptField
                        ref={fieldRef}
                        value={draft}
                        resetKey={chatId ?? ""}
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
                            "col-start-1 row-start-1 block w-full min-w-0 text-sm leading-6 text-text",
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
                </div>

                <div className="flex min-w-0 items-center gap-0.5 p-1.5">
                    <IconButton
                        label="Attach files"
                        tooltip="Attach files (or paste, or drop them here)"
                        side="top"
                        onClick={() => fileInputRef.current?.click()}
                        className="size-7"
                    >
                        <PaperclipIcon className="size-4" />
                    </IconButton>
                    <AccessPicker config={config} onChange={onConfigChange} />
                    {/* The model's name truncates before the access mode's or the buttons do. */}
                    <div className="ml-auto flex min-w-0 items-center justify-end gap-0.5">
                        <ModelPicker config={config} onChange={onConfigChange} handoff={handoff} />
                        {busy && onStop && mode === "send" && <StopButton onStop={onStop} />}
                        <SendButton mode={mode} disabled={disabled} busyCopy={busy ? busyCopy : undefined} />
                    </div>
                </div>
            </form>
            {/* Outside the form: its key handler would catch the viewer's events. */}
            {viewer.viewer}
        </>
    );
}
