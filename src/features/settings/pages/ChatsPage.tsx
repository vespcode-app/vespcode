import type { Catalog, ChatConfig, HarnessId } from "@/proto";
import { useComposerStore } from "@/features/composer/store";
import { defaultConfig, ModelPicker, useCatalog } from "@/features/models";
import { OptionSegments, OptionSelect, type Option } from "../OptionControls";
import { SettingRow, SettingsSection, SwitchRow } from "../SettingsSection";
import { useSetting, useSettingsStore } from "../store";
import {
    DEFAULT_SETTINGS,
    type BusySend,
    type DiffIndicators,
    type DiffStyle,
    type InlineChanges,
    type ToolCalls,
    type TranscriptWidth
} from "../types";

export function ChatsPage() {
    return (
        <>
            <DefaultsSection />
            <SendingSection />
            <TranscriptSection />
            <DiffsSection />
            <ArchivingSection />
            <TitlesSection />
            <TextGenerationSection />
        </>
    );
}

/** The composer's model chip as a form control; text sized like `Select`'s trigger. */
const PICKER_TRIGGER = "h-7 rounded-md border border-border bg-raised text-[13px] text-text";

/**
 * The model, effort and fast mode a new chat starts on, in the composer's own
 * picker. A change also forgets the new-chat view's last pick, so the next
 * chat starts on it.
 */
function DefaultsSection() {
    const chat = useSettingsStore((s) => s.settings.chat);
    const update = useSettingsStore((s) => s.update);
    const defaults = DEFAULT_SETTINGS.chat;
    const set = (patch: Partial<typeof chat>) => {
        void update({ chat: patch });
        useComposerStore.getState().setNewChatConfig(null);
    };
    const onChange = (config: ChatConfig) =>
        set({
            defaultModel: config.model ?? defaults.defaultModel,
            defaultEffort: config.reasoning ?? chat.defaultEffort,
            defaultFastMode: config.modelOptions.fastMode === "on"
        });
    const setting = {
        modified:
            chat.defaultModel !== defaults.defaultModel ||
            chat.defaultEffort !== defaults.defaultEffort ||
            chat.defaultFastMode !== defaults.defaultFastMode,
        reset: () =>
            set({
                defaultModel: defaults.defaultModel,
                defaultEffort: defaults.defaultEffort,
                defaultFastMode: defaults.defaultFastMode
            })
    };

    return (
        <SettingsSection title="Defaults">
            <SettingRow
                label="Model"
                description="What new chats start on; each chat can switch in its composer"
                keywords="default model effort reasoning fast mode opus sonnet haiku fable"
                setting={setting}
                control={
                    <ModelPicker
                        config={defaultConfig(chat)}
                        onChange={onChange}
                        placement="bottom"
                        triggerClassName={PICKER_TRIGGER}
                        harnesses={CLAUDE_ONLY}
                    />
                }
            />
        </SettingsSection>
    );
}

function TitlesSection() {
    const autoTitle = useSetting("chat", "autoTitle");

    return (
        <SettingsSection title="Titles">
            <SwitchRow
                label="Name chats automatically"
                description="Titled from its first prompt; off, its first words name it"
                keywords="title auto name chat rename generate"
                setting={autoTitle}
            />
        </SettingsSection>
    );
}

const ARCHIVE_AFTER: Option<string>[] = [
    { value: "0", label: "Never" },
    { value: "1", label: "After 1 day" },
    { value: "3", label: "After 3 days" },
    { value: "7", label: "After 1 week" },
    { value: "14", label: "After 2 weeks" },
    { value: "30", label: "After 30 days" },
    { value: "90", label: "After 90 days" }
];

/** The presets, plus a hand-set number of days (`settings.json`) as its own entry. */
function archiveOptions(days: number): Option<string>[] {
    if (ARCHIVE_AFTER.some((o) => o.value === String(days))) return ARCHIVE_AFTER;
    const custom = { value: String(days), label: `After ${days} day${days === 1 ? "" : "s"}` };
    return [...ARCHIVE_AFTER, custom].sort((a, b) => Number(a.value) - Number(b.value));
}

function ArchivingSection() {
    const days = useSetting("chat", "autoArchiveDays");

    return (
        <SettingsSection title="Archiving">
            <SettingRow
                label="Archive idle chats"
                description="Pinned and open chats stay"
                keywords="archive auto idle old inactive stale chats days clean up tidy"
                setting={days}
                control={
                    <OptionSelect
                        options={archiveOptions(days.value)}
                        value={String(days.value)}
                        onChange={(value) => days.set(Number(value))}
                        label="Archive idle chats"
                    />
                }
            />
        </SettingsSection>
    );
}

/**
 * The catalog id a stored text model shows as: an id as it is, an alias
 * (`haiku`) as the newest model it names (the catalog lists newest first),
 * empty as Claude's default.
 */
function textModelId(catalog: Catalog | null, stored: string): string | undefined {
    if (!stored) return undefined;
    const models = catalog?.models ?? [];
    return (
        models.find((m) => m.id === stored)?.id ??
        models.find((m) => m.id.startsWith(`claude-${stored}-`))?.id ??
        stored
    );
}

/** The defaults and text runs are Claude's (`chat.*` settings name its models). */
const CLAUDE_ONLY: HarnessId[] = ["claude"];

function TextGenerationSection() {
    const model = useSetting("chat", "textGenerationModel");
    const catalog = useCatalog();
    const config: ChatConfig = {
        harness: "claude",
        model: textModelId(catalog, model.value),
        modelOptions: {},
        access: "full-access",
        plan: false
    };

    return (
        <SettingsSection title="Text generation">
            <SettingRow
                label="Model"
                description="Writes chat titles and short labels; small is quick and cheap"
                keywords="text generation model title haiku sonnet opus label"
                setting={model}
                control={
                    <ModelPicker
                        config={config}
                        onChange={(next) => next.model && model.set(next.model)}
                        placement="bottom"
                        triggerClassName={PICKER_TRIGGER}
                        modelOnly
                        harnesses={CLAUDE_ONLY}
                    />
                }
            />
        </SettingsSection>
    );
}

const TOOL_CALLS: Option<ToolCalls>[] = [
    { value: "all", label: "Show all" },
    { value: "hide-successful", label: "Hide successful" },
    { value: "final-only", label: "Final reply only" }
];

const WIDTHS: Option<TranscriptWidth>[] = [
    { value: "narrow", label: "Narrow" },
    { value: "default", label: "Default" },
    { value: "wide", label: "Wide" },
    { value: "full", label: "Full" }
];

function TranscriptSection() {
    const reasoning = useSetting("chat", "reasoningExpanded");
    const toolOutput = useSetting("chat", "toolOutputExpanded");
    const toolCalls = useSetting("chat", "toolCalls");
    const compact = useSetting("chat", "compactTranscript");
    const width = useSetting("chat", "transcriptWidth");

    return (
        <SettingsSection title="Transcript">
            <SettingRow
                label="Width"
                description="How wide the transcript and composer may grow"
                keywords="transcript width narrow wide full column lane max"
                setting={width}
                controlClassName="w-auto"
                control={
                    <OptionSegments options={WIDTHS} value={width.value} onChange={width.set} label="Transcript width" />
                }
            />
            <SwitchRow
                label="Compact"
                description="Less space between and inside turns"
                keywords="compact dense density spacing tight transcript"
                setting={compact}
            />
            <SettingRow
                label="Tool calls"
                description="Which of a turn's steps the transcript shows"
                keywords="tool calls visibility hide successful failed final reply only answer thinking transcript"
                setting={toolCalls}
                control={
                    <OptionSelect options={TOOL_CALLS} value={toolCalls.value} onChange={toolCalls.set} label="Tool calls" />
                }
            />
            <SwitchRow
                label="Expand thinking"
                description="Show the agent's thoughts in full rather than a one-line preview"
                keywords="reasoning thinking thoughts expand collapse transcript"
                setting={reasoning}
            />
            <SwitchRow
                label="Expand tool output"
                description="Show each tool call's output, diff or command open"
                keywords="tool output expand collapse transcript diff command"
                setting={toolOutput}
            />
        </SettingsSection>
    );
}

const DIFF_STYLES: Option<DiffStyle>[] = [
    { value: "unified", label: "Unified" },
    { value: "split", label: "Split" }
];

const INDICATORS: Option<DiffIndicators>[] = [
    { value: "classic", label: "+ / −" },
    { value: "bars", label: "Bars" },
    { value: "none", label: "None" }
];

const INLINE_CHANGES: Option<InlineChanges>[] = [
    { value: "word", label: "Words" },
    { value: "char", label: "Characters" },
    { value: "off", label: "Off" }
];

function DiffsSection() {
    const wrap = useSetting("diffs", "wrapLines");
    const indicators = useSetting("diffs", "indicators");
    const inline = useSetting("diffs", "inlineChanges");
    const style = useSetting("diffs", "style");

    return (
        <SettingsSection title="Diffs">
            <SettingRow
                label="Changes layout"
                description="How the changes tab shows a diff"
                keywords="diff split unified side by side columns layout changes tab"
                setting={style}
                controlClassName="w-auto"
                control={
                    <OptionSegments options={DIFF_STYLES} value={style.value} onChange={style.set} label="Changes layout" />
                }
            />
            <SwitchRow
                label="Wrap lines"
                description="Long lines wrap rather than scroll sideways"
                keywords="diff wrap lines overflow scroll long"
                setting={wrap}
            />
            <SettingRow
                label="Change markers"
                description="How added and removed lines are marked"
                keywords="diff indicators markers plus minus bars gutter"
                setting={indicators}
                controlClassName="w-auto"
                control={
                    <OptionSegments
                        options={INDICATORS}
                        value={indicators.value}
                        onChange={indicators.set}
                        label="Change markers"
                    />
                }
            />
            <SettingRow
                label="Inline changes"
                description="Highlight what changed inside a line"
                keywords="diff inline word character highlight changes"
                setting={inline}
                controlClassName="w-auto"
                control={
                    <OptionSegments
                        options={INLINE_CHANGES}
                        value={inline.value}
                        onChange={inline.set}
                        label="Inline changes"
                    />
                }
            />
        </SettingsSection>
    );
}

const BUSY_SEND: Option<BusySend>[] = [
    { value: "queue", label: "Queue" },
    { value: "after-tool", label: "Steer" },
    { value: "interrupt", label: "Interrupt" }
];

function SendingSection() {
    const busySend = useSetting("chat", "busySend");
    const suggestions = useSetting("chat", "promptSuggestions");

    return (
        <SettingsSection title="Sending">
            <SettingRow
                label="While the agent works"
                description="When a prompt sent mid-turn reaches the agent"
                keywords="busy send queue steer interrupt follow up while working after tool call"
                setting={busySend}
                control={
                    <OptionSelect
                        options={BUSY_SEND}
                        value={busySend.value}
                        onChange={busySend.set}
                        label="While the agent works"
                    />
                }
            />
            <SwitchRow
                label="Suggest next prompt"
                description="Tab takes the agent's guess at your next message"
                keywords="prompt suggestion tab complete autocomplete next message predict"
                setting={suggestions}
            />
        </SettingsSection>
    );
}
