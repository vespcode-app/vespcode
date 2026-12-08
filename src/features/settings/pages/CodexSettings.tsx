import { codex } from "@/features/codex/store";
import { SettingsSection } from "../SettingsSection";
import { AccountSection, LocationRow } from "./ProviderSections";

/**
 * Codex's settings under its header in Settings › Providers: its ChatGPT
 * account and where its CLI is.
 */
export function CodexSettings() {
    return (
        <>
            <AccountSection provider={codex} label="ChatGPT account" />
            <SettingsSection title="Installation">
                <LocationRow provider={codex} />
            </SettingsSection>
        </>
    );
}
