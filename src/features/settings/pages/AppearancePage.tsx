import { FolderOpenIcon } from "@phosphor-icons/react";
import { FontPicker } from "@/features/fonts/FontPicker";
import { LayoutSection } from "./LayoutSection";
import { ThemePicker } from "@/features/theme/ThemePicker";
import { themesApi } from "@/features/theme/store";
import { isTauri } from "@/lib/platform";
import { Button } from "@/ui";
import { OptionSelect, type Option } from "../OptionControls";
import { SettingRow, SettingsSection } from "../SettingsSection";
import { useSetting } from "../store";
import type { DockUsageStyle } from "../types";

export function AppearancePage() {
    return (
        <>
            <ThemeSection />
            <FontSection />
            <LayoutSection />
            <DockSection />
        </>
    );
}

const DOCK_STYLES: Option<DockUsageStyle>[] = [
    { value: "split", label: "Split ring" },
    { value: "concentric", label: "Two rings" },
    { value: "twin", label: "Side by side" },
    { value: "badge", label: "Ring and badge" },
    { value: "single", label: "Most used only" }
];

const DOCK_STYLE_HINTS: Record<DockUsageStyle, string> = {
    split: "Left half the session (5h), right half the week",
    concentric: "Outer ring the session (5h), inner ring the week",
    twin: "Two small rings under the mark: session (5h), then week",
    badge: "The ring is the session (5h), the corner badge the week",
    single: "One ring for whichever limit is closest"
};

function DockSection() {
    const style = useSetting("appearance", "dockUsageStyle");

    return (
        <SettingsSection title="Dock">
            <SettingRow
                label="Usage ring"
                description={DOCK_STYLE_HINTS[style.value]}
                keywords="usage dock ring style split concentric badge session weekly 5h week limits plan"
                setting={style}
                control={
                    <OptionSelect options={DOCK_STYLES} value={style.value} onChange={style.set} label="Usage ring" />
                }
            />
        </SettingsSection>
    );
}

function ThemeSection() {
    const theme = useSetting("appearance", "theme");

    return (
        <SettingsSection title="Theme">
            <SettingRow
                label="Theme"
                description="Colours for the whole app"
                keywords="theme colors colours dark light palette appearance"
                setting={theme}
                controlClassName="w-56"
                control={<ThemePicker value={theme.value} onChange={theme.set} />}
            />
            <SettingRow
                label="Custom themes"
                description="Drop a theme's .json file in the themes folder"
                keywords="theme custom user folder directory json colors colours import"
                controlClassName="w-auto"
                control={
                    isTauri && (
                        <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void themesApi.openDir()}
                        >
                            <FolderOpenIcon />
                            Open folder
                        </Button>
                    )
                }
            />
        </SettingsSection>
    );
}

function FontSection() {
    const fontFamily = useSetting("appearance", "fontFamily");
    const codeFont = useSetting("appearance", "codeFontFamily");

    return (
        <SettingsSection title="Font">
            <SettingRow
                label="Interface font"
                description="The typeface for the app's text"
                keywords="font family typeface typography text ui geist system sf pro"
                setting={fontFamily}
                controlClassName="w-56"
                control={<FontPicker value={fontFamily.value} onChange={fontFamily.set} />}
            />
            <SettingRow
                label="Code font"
                description="The typeface for code blocks and diffs"
                keywords="font family typeface monospace mono code diff editor"
                setting={codeFont}
                controlClassName="w-56"
                control={
                    <FontPicker
                        value={codeFont.value}
                        onChange={codeFont.set}
                        label="Code font"
                        fallback="ui-monospace, monospace"
                        empty="System monospace"
                    />
                }
            />
        </SettingsSection>
    );
}
