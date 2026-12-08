import { grok } from "@/features/grok/store";
import { SettingsSection } from "../SettingsSection";
import { AccountSection, LocationRow } from "./ProviderSections";

/**
 * Grok's settings under its header in Settings › Providers: its account
 * and where its CLI is. Its plan's usage is on Settings › Usage.
 */
export function GrokSettings() {
    return (
        <>
            <AccountSection provider={grok} label="Grok account" />
            <SettingsSection title="Installation">
                <LocationRow provider={grok} />
            </SettingsSection>
        </>
    );
}
