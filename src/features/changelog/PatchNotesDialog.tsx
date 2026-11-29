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
            <Modal.Content size="xl" className="h-[min(38rem,100%)] gap-0 overflow-hidden p-0">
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
            <nav aria-label="Releases" className="flex w-44 shrink-0 flex-col border-r border-border">
                <Modal.Header className="px-4 pt-4 pb-3">
                    <Modal.Title>Patch notes</Modal.Title>
                </Modal.Header>
                <div onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
                    {RELEASES.map((r) => (
                        <button
                            key={r.version}
                            type="button"
                            aria-current={r.version === selected || undefined}
                            onClick={() => setSelected(r.version)}
                            className={cn(
                                "flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-left text-xs outline-none select-none",
                                "text-muted transition-colors duration-100 hover:bg-hover hover:text-text",
                                "focus-visible:ring-1 focus-visible:ring-accent",
                                r.version === selected && "bg-hover text-text"
                            )}
                        >
                            <span className="min-w-0 flex-1 truncate font-medium tabular-nums">{r.version}</span>
                            {r.date && <span className="shrink-0 text-[11px] text-muted/75">{shortDate(r.date)}</span>}
                            {r.version === CURRENT_VERSION && (
                                <span aria-label="Installed" className="size-1.5 shrink-0 rounded-full bg-accent" />
                            )}
                        </button>
                    ))}
                </div>
            </nav>
            {release ? (
                // Keyed, so another release starts scrolled to its top.
                <Modal.Body key={release.version} className="mx-0 px-6 pt-5 pb-6">
                    <ReleaseView release={release} />
                </Modal.Body>
            ) : (
                <Modal.Body className="mx-0 flex items-center justify-center px-6 text-muted">
                    No patch notes yet.
                </Modal.Body>
            )}
        </div>
    );
}

function ReleaseView({ release }: { release: Release }) {
    const unreleased = release.version === UNRELEASED;
    return (
        <article className="flex flex-col gap-5">
            <header className="flex flex-col gap-1 pr-8">
                <div className="flex items-center gap-2">
                    <h2 className="text-xl leading-tight font-semibold tabular-nums">
                        {unreleased ? "Unreleased" : release.version}
                    </h2>
                    {release.version === CURRENT_VERSION && <Badge accent>Installed</Badge>}
                    {isPrerelease(release.version) && <Badge>Pre-release</Badge>}
                    {unreleased && <Badge>Dev build</Badge>}
                </div>
                {release.date && <p className="text-xs text-muted">{longDate(release.date)}</p>}
            </header>
            <Notes notes={release} />
        </article>
    );
}

function Badge({ accent, children }: { accent?: boolean; children: string }) {
    return (
        <span
            className={cn(
                "rounded-full px-2 py-0.5 text-[11px] leading-none font-medium",
                accent ? "bg-accent/15 text-accent" : "bg-raised text-muted"
            )}
        >
            {children}
        </span>
    );
}

/** `YYYY-MM-DD` as a local date, not UTC midnight. */
const toDate = (date: string) => new Date(`${date}T00:00:00`);
const shortDate = (date: string) => toDate(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDate = (date: string) =>
    toDate(date).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
