import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CaretRightIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";
import { Button, Input, Modal } from "@/ui";
import { getSettingsPage, SETTINGS_CATEGORIES, SETTINGS_PAGES } from "./pages";
import { SettingsQueryContext } from "./search";
import { useSettingsStore, type SettingsPageId } from "./store";

/** Open from anywhere with `settings.open()`, Mod+, or the dock's settings button. */
export function SettingsModal() {
    const isOpen = useSettingsStore((s) => s.isOpen);
    const setOpen = useSettingsStore((s) => s.setOpen);
    const pageId = useSettingsStore((s) => s.page);
    const setPage = useSettingsStore((s) => s.setPage);
    const [query, setQuery] = useState("");
    const searching = query.trim().length > 0;
    const scroller = useRef<HTMLDivElement>(null);

    const page = getSettingsPage(pageId);
    const Page = page.Component;

    // Reopening lands on the page, not on last time's search.
    const [wasOpen, setWasOpen] = useState(isOpen);
    if (isOpen !== wasOpen) {
        setWasOpen(isOpen);
        if (!isOpen) setQuery("");
    }

    useEffect(() => {
        scroller.current?.scrollTo({ top: 0 });
    }, [pageId, searching]);

    const go = (id: SettingsPageId) => {
        setPage(id);
        setQuery("");
    };

    return (
        <Modal open={isOpen} onOpenChange={setOpen}>
            <Modal.Content
                size="xl"
                showCloseButton={false}
                className="h-[min(40rem,100%)] flex-row gap-0 overflow-hidden rounded-lg p-0"
            >
                {/* The nav on the dialog's own surface; its search row lines up with the page's header. */}
                <aside className="flex w-52 shrink-0 flex-col border-r border-border bg-surface">
                    <div className="flex h-12 shrink-0 items-center px-2">
                        <SearchInput query={query} onChange={setQuery} />
                    </div>

                    <SettingsNav activeId={searching ? null : pageId} onSelect={go} />
                </aside>

                <div className="flex min-w-0 flex-1 flex-col bg-bg">
                    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border/80 pr-3 pl-8">
                        <Modal.Title className="min-w-0 flex-1 truncate text-base leading-tight font-medium">
                            {searching ? "Search results" : page.label}
                        </Modal.Title>
                        <Modal.Close
                            aria-label="Close settings"
                            render={<Button variant="ghost" size="icon-xs" />}
                            className="text-muted hover:bg-hover hover:text-text"
                        >
                            <XIcon className="size-4" />
                        </Modal.Close>
                    </header>

                    <div
                        ref={scroller}
                        className="min-h-0 flex-1 overflow-y-auto pt-5 pr-6 pb-10 pl-8 [scrollbar-gutter:stable]"
                    >
                        <SettingsQueryContext.Provider value={query.trim().toLowerCase()}>
                            {searching ? (
                                <SearchResults onOpenPage={go} />
                            ) : (
                                <div key={page.id} className="flex flex-col gap-7">
                                    <Page />
                                </div>
                            )}
                        </SettingsQueryContext.Provider>
                    </div>
                </div>
            </Modal.Content>
        </Modal>
    );
}

function SearchInput({ query, onChange }: { query: string; onChange: (query: string) => void }) {
    return (
        <Input.Group size="xs" className="bg-bg">
            <Input.Addon>
                <MagnifyingGlassIcon />
            </Input.Addon>
            <Input
                value={query}
                placeholder="Search settings"
                aria-label="Search settings"
                spellCheck={false}
                onChange={(event) => onChange(event.target.value)}
                onKeyDown={(event) => {
                    // First Escape clears the query, the next closes the modal.
                    if (event.key === "Escape" && query) {
                        event.stopPropagation();
                        onChange("");
                    }
                }}
            />
            {query && (
                <Input.Addon>
                    <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="Clear search"
                        onClick={() => onChange("")}
                        className="size-5 text-muted hover:text-text"
                    >
                        <XIcon className="size-3" weight="bold" />
                    </Button>
                </Input.Addon>
            )}
        </Input.Group>
    );
}

/** Up/Down (and Home/End) move between pages, like a native tab list. */
function SettingsNav({
    activeId,
    onSelect
}: {
    activeId: SettingsPageId | null;
    onSelect: (id: SettingsPageId) => void;
}) {
    const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button")
        );
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0) return;
        const next =
            event.key === "ArrowDown"
                ? (index + 1) % buttons.length
                : event.key === "ArrowUp"
                  ? (index - 1 + buttons.length) % buttons.length
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? buttons.length - 1
                      : null;
        if (next === null) return;
        event.preventDefault();
        buttons[next]!.focus();
        buttons[next]!.click();
    };

    return (
        <nav
            aria-label="Settings pages"
            onKeyDown={onKeyDown}
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pt-1 pb-2"
        >
            {SETTINGS_CATEGORIES.map((category) => (
                <div
                    key={category.id}
                    role="group"
                    aria-labelledby={`settings-category-${category.id}`}
                    className="flex flex-col gap-px"
                >
                    <div
                        id={`settings-category-${category.id}`}
                        className="flex h-6.5 items-center px-2 text-xs font-medium text-muted select-none"
                    >
                        {category.label}
                    </div>
                    {category.pages.map(({ id, label, icon: Icon }) => {
                        const active = activeId === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                aria-current={active ? "page" : undefined}
                                onClick={() => onSelect(id)}
                                className={cn(
                                    "flex h-7.5 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none",
                                    "transition-colors duration-150",
                                    active
                                        ? "bg-hover text-text"
                                        : "text-muted hover:bg-hover/60 hover:text-text focus-visible:bg-hover/60 focus-visible:text-text"
                                )}
                            >
                                <Icon
                                    className={cn(
                                        "size-3.5 shrink-0",
                                        active ? "text-text" : "text-muted"
                                    )}
                                />
                                <span className="min-w-0 truncate">{label}</span>
                            </button>
                        );
                    })}
                </div>
            ))}
        </nav>
    );
}

/** Every page, each filtering its own rows; empty pages and sections hide via `:has()`. */
function SearchResults({ onOpenPage }: { onOpenPage: (id: SettingsPageId) => void }) {
    return (
        <div className="flex flex-col gap-10 [&:has([data-setting-row])>[data-no-matches]]:hidden">
            {SETTINGS_PAGES.map(({ id, label, icon: Icon, Component }) => (
                <div
                    key={id}
                    className="flex flex-col gap-4 [&:not(:has([data-setting-row]))]:hidden"
                >
                    <button
                        type="button"
                        onClick={() => onOpenPage(id)}
                        className="group/page -mx-2 flex h-7 w-fit items-center gap-2 rounded-md px-2 text-[13px] font-medium text-text outline-none transition-colors duration-150 hover:bg-hover/60 focus-visible:bg-hover/60"
                    >
                        <Icon className="size-3.5 shrink-0 text-muted group-hover/page:text-text" />
                        {label}
                        <CaretRightIcon className="size-3 shrink-0 text-muted" />
                    </button>
                    <div className="flex flex-col gap-7">
                        <Component />
                    </div>
                </div>
            ))}

            <div data-no-matches className="flex flex-col items-center gap-2 py-16 text-center">
                <MagnifyingGlassIcon className="size-5 text-muted" />
                <p className="text-[13px] text-muted">No settings match</p>
            </div>
        </div>
    );
}
