import { ClockCounterClockwiseIcon, GitDiffIcon, GlobeIcon, TerminalWindowIcon, type Icon } from "@phosphor-icons/react";
import { openBrowser } from "@/features/browser";
import { openChangesTab, useCurrentFolder } from "@/features/changes";
import { openHistoryTab } from "@/features/history";
import { openTerminal } from "@/features/terminal";
import { ShortcutKeys, useBinding, type ActionId } from "@/keybindings";
import { cn } from "@/lib/cn";
import { Menu } from "@/ui";

/** What the tabs panel can open; the folder's changes and history need a folder. */
const CHOICES: {
    label: string;
    icon: Icon;
    shortcut: ActionId;
    needsFolder: boolean;
    open: (folder: string | null) => void;
}[] = [
    { label: "Terminal", icon: TerminalWindowIcon, shortcut: "newTerminal", needsFolder: false, open: () => openTerminal() },
    { label: "Browser", icon: GlobeIcon, shortcut: "newBrowserTab", needsFolder: false, open: () => openBrowser() },
    { label: "Changes", icon: GitDiffIcon, shortcut: "showChanges", needsFolder: true, open: (folder) => openChangesTab(folder) },
    {
        label: "History",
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
 * (those needing a folder off without one), or as the empty panel's rows
 * (those left out).
 */
export function OpenTabChoices({ as }: { as: "menu" | "rows" }) {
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
            <button
                key={shortcut}
                type="button"
                onClick={() => open(folder)}
                className={cn(
                    "group/choice flex h-7.5 items-center gap-2 rounded-md px-2 text-[13px] text-muted outline-none",
                    "transition-colors duration-150 hover:bg-hover/60 hover:text-text focus-visible:bg-hover/60 focus-visible:text-text"
                )}
            >
                <Glyph className="size-3.5 shrink-0 transition-colors duration-150 group-hover/choice:text-text" />
                {label}
                <Keys action={shortcut} />
            </button>
        );
    });
}
