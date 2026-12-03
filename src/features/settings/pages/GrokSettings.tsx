import { grok } from "@/features/grok/store";
import { SettingsSection } from "../SettingsSection";
import { AccountSection, LocationRow, UsageSection } from "./ProviderSections";

/**
 * Grok's settings under its header in Settings › Providers: its account and
 * the plan's usage, and where its CLI is.
 */
export function GrokSettings() {
    return (
        <>
            <AccountSection provider={grok} label="Grok account" />
            <UsageSection provider={grok} signedOutHint="Shown for a Grok subscription login" dock="grok" />
            <SettingsSection title="Installation">
                <LocationRow provider={grok} />
            </SettingsSection>
        </>
    );
}
