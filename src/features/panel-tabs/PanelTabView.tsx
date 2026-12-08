import { lazy, Suspense, useEffect, useRef } from "react";
import { BrowserView } from "@/features/browser";
import { focusWhenShown, loadFileTab } from "@/features/editor";
import { loadTerminalView } from "@/features/terminal";
import { OpenTabChoices } from "./OpenTabChoices";
import { usePanelTabsStore, type PanelTab } from "./store";

// Each kind's code (CodeMirror, xterm, the diff views) loads the first time one is shown.
const FileTab = lazy(() => loadFileTab().then((m) => ({ default: m.FileTab })));
const TerminalView = lazy(() => loadTerminalView().then((m) => ({ default: m.TerminalView })));
const TaskOutputView = lazy(() =>
    import("@/features/terminal/TaskOutputView").then((m) => ({ default: m.TaskOutputView }))
);
const ChangesTab = lazy(() => import("@/features/changes/ChangesTab").then((m) => ({ default: m.ChangesTab })));
const HistoryTab = lazy(() => import("@/features/history/HistoryTab").then((m) => ({ default: m.HistoryTab })));
const CommitTab = lazy(() => import("@/features/history/CommitTab").then((m) => ({ default: m.CommitTab })));

/** The shown tab's content, or what can be opened when there's none. */
export function PanelTabView() {
    const tab = usePanelTabsStore((s) => s.tabs.find((t) => t.id === s.activeId));
    const panel = useFocusHandover(tab);
    if (!tab) return <Empty />;
    return (
        <div ref={panel} role="tabpanel" className="flex min-h-0 flex-1 flex-col">
            <Suspense>
                <Content tab={tab} />
            </Suspense>
        </div>
    );
}

function Content({ tab }: { tab: PanelTab }) {
    if (tab.kind === "terminal") return <TerminalView key={tab.id} id={tab.id} />;
    if (tab.kind === "browser") return <BrowserView key={tab.id} id={tab.id} />;
    if (tab.kind === "output" && tab.output) return <TaskOutputView key={tab.id} id={tab.id} {...tab.output} />;
    if (tab.kind === "file" && tab.file) {
        return <FileTab key={tab.id} id={tab.id} cwd={tab.file.cwd} path={tab.file.path} />;
    }
    if (tab.kind === "diff" && tab.diff) {
        return <ChangesTab key={tab.id} id={tab.id} {...tab.diff} />;
    }
    if (tab.kind === "history" && tab.history) {
        return <HistoryTab key={tab.id} id={tab.id} cwd={tab.history.cwd} />;
    }
    if (tab.kind === "commit" && tab.commit) {
        return (
            // A new commit in the same tab starts over: no old scroll or folds.
            <CommitTab key={`${tab.id}:${tab.commit.sha}`} id={tab.id} cwd={tab.commit.cwd} sha={tab.commit.sha} />
        );
    }
    return null;
}

/**
 * A tab that closes takes the focus with it, and the close-tab shortcut
 * would then close the chat's tab: when the focus was in the tabs panel, the
 * tab shown next gets it. Returns the ref for the tab's panel.
 */
function useFocusHandover(tab: PanelTab | undefined) {
    const panel = useRef<HTMLDivElement>(null);
    // Whether the focus was last put in the tabs panel (its strip counts: × is there).
    const within = useRef(false);

    useEffect(() => {
        const onFocusIn = (event: FocusEvent) => {
            within.current = !!panel.current?.parentElement?.contains(event.target as Node);
        };
        document.addEventListener("focusin", onFocusIn);
        return () => document.removeEventListener("focusin", onFocusIn);
    }, []);

    const id = tab?.id;
    const kind = tab?.kind;
    // A commit tab starts over on a new commit, dropping the focus too.
    const shown = tab?.commit ? `${id}:${tab.commit.sha}` : id;
    useEffect(() => {
        if (!id || !within.current) return;
        // Only when the focus went with what was shown, not when it's elsewhere by now.
        const focused = document.activeElement;
        if (focused && focused !== document.body) return;
        if (kind === "file") focusWhenShown(id);
        // A terminal (a shell's output too) focuses itself as it's shown.
        else if (kind !== "terminal" && kind !== "output") {
            (panel.current?.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
        }
    }, [shown, id, kind]);

    return panel;
}

function Empty() {
    return (
        // A little above the middle, where the eye lands.
        <div className="flex min-h-0 flex-1 items-center justify-center p-4 pb-[12vh]">
            {/* Grid sizes every row to the widest one, so labels and keys never overflow. */}
            <div className="grid min-w-64">
                <p className="px-2 pb-1 text-xs text-muted">Open a tab</p>
                <OpenTabChoices as="rows" />
            </div>
        </div>
    );
}
