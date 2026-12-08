import { antigravity } from "@/features/antigravity/store";
import { SettingsSection } from "../SettingsSection";
import { AccountSection, LocationRow } from "./ProviderSections";

/**
 * Antigravity's settings under its header in Settings › Providers: its
 * Google account and where its CLI is.
 */
export function AntigravitySettings() {
    return (
        <>
            <AccountSection provider={antigravity} label="Google account" />
            <SettingsSection title="Installation">
                <LocationRow provider={antigravity} />
            </SettingsSection>
        </>
    );
}
