import { useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { Modal } from "@/ui";
import { Notes } from "./Notes";
import { UNRELEASED, type Release } from "./parse";
import { CURRENT_VERSION, isPrerelease, RELEASES } from "./releases";
import { usePatchNotesStore } from "./store";

/** Every release's notes: the versions down the side, the picked one's notes beside them. */
export function PatchNotesDialog() {
    const isOpen = usePatchNotesStore((s) => s.isOpen);
    const close = usePatchNotesStore((s) => s.close);

    return (
        <Modal open={isOpen} onOpenChange={(open) => !open && close()}>
            <Modal.Content size="xl" className="h-[min(38rem,100%)] gap-0 overflow-hidden rounded-lg p-0">
                {/* Mounted per opening, so each one starts on the newest release. */}
                <PatchNotes />
            </Modal.Content>
        </Modal>
    );
}

function PatchNotes() {
    const [selected, setSelected] = useState(() => RELEASES[0]?.version);
    const release = RELEASES.find((r) => r.version === selected);

    // Up and down walk the versions, as in a list.
    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const index = RELEASES.findIndex((r) => r.version === selected);
        const next = Math.min(RELEASES.length - 1, Math.max(0, index + step));
        setSelected(RELEASES[next].version);
        e.currentTarget.querySelectorAll("button")[next]?.focus();
    };

    return (
        <div className="flex min-h-0 flex-1">
            <nav aria-label="Releases" className="flex w-44 shrink-0 flex-col border-r border-border/80">
                <Modal.Header className="h-10 shrink-0 justify-center px-3">
                    <Modal.Title className="text-[13px] font-medium">Patch notes</Modal.Title>
                </Modal.Header>
                <div onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2">
                    {RELEASES.map((r) => (
                        <button
                            key={r.version}
                            type="button"
                            aria-current={r.version === selected || undefined}
                            onClick={() => setSelected(r.version)}
                            className={cn(
                                "flex h-7.5 shrink-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none select-none",
                                "transition-colors duration-150",
                                r.version === selected
                                    ? "bg-hover text-text"
                                    : "text-muted hover:bg-hover/60 focus-visible:bg-hover/60 focus-visible:text-text"
                            )}
                        >
                            <span className="min-w-0 flex-1 truncate tabular-nums">{r.version}</span>
                            {r.version === CURRENT_VERSION && (
                                <span role="img" aria-label="Installed" className="size-1.5 shrink-0 rounded-full bg-success" />
                            )}
                            {r.date && (
                                <span className="shrink-0 text-[11px] text-muted tabular-nums">{shortDate(r.date)}</span>
                            )}
                        </button>
                    ))}
                </div>
            </nav>
            {release ? (
                // Keyed, so another release starts scrolled to its top.
                <Modal.Body key={release.version} className="mx-0 px-8 pt-6 pb-8">
                    <ReleaseView release={release} />
                </Modal.Body>
            ) : (
                <Modal.Body className="mx-0 flex items-center justify-center px-6 text-[13px] text-muted">
                    No patch notes yet.
                </Modal.Body>
            )}
        </div>
    );
}

function ReleaseView({ release }: { release: Release }) {
    const unreleased = release.version === UNRELEASED;
    // What the version is, after its date, as plain words.
    const about = [
        release.date && longDate(release.date),
        release.version === CURRENT_VERSION && "Installed",
        isPrerelease(release.version) && "Pre-release",
        unreleased && "Dev build"
    ].filter(Boolean);
    return (
        <article className="flex max-w-[640px] flex-col gap-6">
            <header className="flex flex-col gap-0.5 border-b border-border/80 pr-8 pb-4">
                <h2 className="text-base font-medium tabular-nums">{unreleased ? "Unreleased" : release.version}</h2>
                {about.length > 0 && <p className="text-xs text-muted">{about.join(" · ")}</p>}
            </header>
            <Notes notes={release} />
        </article>
    );
}

/** `YYYY-MM-DD` as a local date, not UTC midnight. */
const toDate = (date: string) => new Date(`${date}T00:00:00`);
const shortDate = (date: string) => toDate(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDate = (date: string) =>
    toDate(date).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
