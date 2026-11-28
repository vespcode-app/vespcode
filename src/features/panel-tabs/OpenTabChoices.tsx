import { ClockCounterClockwiseIcon, GitDiffIcon, GlobeIcon, TerminalWindowIcon, type Icon } from "@phosphor-icons/react";
import { openBrowser } from "@/features/browser";
import { openChangesTab, useCurrentFolder } from "@/features/changes";
import { openHistoryTab } from "@/features/history";
import { openTerminal } from "@/features/terminal";
import { ShortcutKeys, useBinding, type ActionId } from "@/keybindings";
import { Button, Menu } from "@/ui";

/** What the tabs panel can open; the folder's changes and history need a folder. */
const CHOICES: {
    label: string;
    icon: Icon;
    shortcut: ActionId;
    needsFolder: boolean;
    open: (folder: string | null) => void;
}[] = [
    { label: "New terminal", icon: TerminalWindowIcon, shortcut: "newTerminal", needsFolder: false, open: () => openTerminal() },
    { label: "New browser tab", icon: GlobeIcon, shortcut: "newBrowserTab", needsFolder: false, open: () => openBrowser() },
    { label: "Show changes", icon: GitDiffIcon, shortcut: "showChanges", needsFolder: true, open: (folder) => openChangesTab(folder) },
    {
        label: "Show history",
        icon: ClockCounterClockwiseIcon,
        shortcut: "showHistory",
        needsFolder: true,
        open: (folder) => openHistoryTab(folder)
    }
];

function Keys({ action }: { action: ActionId }) {
    return <ShortcutKeys shortcut={useBinding(action)} variant="plain" className="ml-auto pl-4" />;
}

/**
 * The tabs that can be opened, with their shortcuts: as the + menu's items
 * (those needing a folder off without one), or as the empty panel's buttons
 * (those left out).
 */
export function OpenTabChoices({ as }: { as: "menu" | "buttons" }) {
    const folder = useCurrentFolder();
    return CHOICES.map(({ label, icon: Glyph, shortcut, needsFolder, open }) => {
        const unavailable = needsFolder && !folder;
        if (as === "menu") {
            return (
                <Menu.Item key={shortcut} disabled={unavailable} onClick={() => open(folder)}>
                    <Glyph className="size-3.5 text-muted" />
                    {label}
                    <Keys action={shortcut} />
                </Menu.Item>
            );
        }
        if (unavailable) return null;
        return (
            <Button key={shortcut} variant="outline" size="sm" onClick={() => open(folder)} className="justify-start gap-2">
                <Glyph className="size-3.5" />
                {label}
                <Keys action={shortcut} />
            </Button>
        );
    });
}
