import { OptionSelect, type Option } from "../OptionControls";
import { SettingRow, SettingsSection } from "../SettingsSection";
import { useSetting } from "../store";
import type { FileLinks, WebLinks } from "../types";

/** Settings that don't belong to any one feature's page; a section each. */
export function GeneralPage() {
    return <LinksSection />;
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
