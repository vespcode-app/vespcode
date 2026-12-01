import { OptionSegments, OptionSelect, type Option } from "../OptionControls";
import { SettingRow, SettingsSection, SwitchRow } from "../SettingsSection";
import { useSetting } from "../store";
import type { DiffIndicators, DiffStyle, FileLinks, InlineChanges, WebLinks } from "../types";

/** Settings that don't belong to any one feature's page; a section each. */
export function GeneralPage() {
    return (
        <>
            <SystemSection />
            <LinksSection />
            <DiffsSection />
        </>
    );
}

function SystemSection() {
    const keepAwake = useSetting("system", "keepAwake");

    return (
        <SettingsSection title="System">
            <SwitchRow
                label="Keep computer awake"
                description="No sleep while agents work; the screen may still turn off"
                keywords="keep awake sleep prevent caffeinate power idle standby suspend system pc mac agents running"
                setting={keepAwake}
            />
        </SettingsSection>
    );
}

const WEB: Option<WebLinks>[] = [
    { value: "auto", label: "Local ones in a tab" },
    { value: "browser-tab", label: "Browser tab" },
    { value: "system", label: "System browser" }
];

const FILES: Option<FileLinks>[] = [
    { value: "file-tab", label: "File tab" },
    { value: "default-app", label: "Default app" }
];

/** Where links clicked in chats and terminals open. */
function LinksSection() {
    const web = useSetting("links", "web");
    const files = useSetting("links", "files");

    return (
        <SettingsSection title="Links">
            <SettingRow
                label="Web links"
                description="From chats and terminals; a tab here lets the agent see the page too"
                keywords="web link url browser tab system external open localhost dev server"
                setting={web}
                control={<OptionSelect options={WEB} value={web.value} onChange={web.set} label="Web links" />}
            />
            <SettingRow
                label="File links"
                description="Files an agent names in its replies"
                keywords="file link path markdown open editor tab default app external"
                setting={files}
                control={<OptionSelect options={FILES} value={files.value} onChange={files.set} label="File links" />}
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

/** Every diff in the app: the transcript's edits, the changes tab, a turn's changes. */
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
