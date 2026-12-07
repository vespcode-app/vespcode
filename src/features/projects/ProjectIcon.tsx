import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { chatsApi } from "@/features/chats/api";
import { useProjectName } from "./store";

/**
 * Each folder's icon (`folder_icon`: its favicon or app icon as a data URL,
 * or null), looked up once per launch. Settled values are kept apart so a
 * known icon draws on the first render instead of flashing the monogram.
 */
const pending = new Map<string, Promise<string | null>>();
const settled = new Map<string, string | null>();

function loadIcon(path: string): Promise<string | null> {
    let request = pending.get(path);
    if (!request) {
        request = chatsApi
            .folderIcon(path)
            .catch(() => null)
            .then((icon) => {
                settled.set(path, icon);
                return icon;
            });
        pending.set(path, request);
    }
    return request;
}

/**
 * A project folder's icon: its own favicon when it has one, else its name's
 * first letter in a hairline square, in the text's colour (`selected` lifts
 * it to `text`).
 */
export function ProjectIcon({
    path,
    selected = false,
    className
}: {
    path: string;
    selected?: boolean;
    className?: string;
}) {
    // Per path: another folder starts over with what's known of it.
    const [state, setState] = useState(() => ({ path, icon: settled.get(path) ?? null, broken: false }));
    if (state.path !== path) setState({ path, icon: settled.get(path) ?? null, broken: false });
    const { icon, broken } = state;
    const setBroken = () => setState((s) => ({ ...s, broken: true }));
    const name = useProjectName(path);

    useEffect(() => {
        let live = true;
        void loadIcon(path).then((next) => {
            if (live) setState((s) => (s.path === path ? { ...s, icon: next } : s));
        });
        return () => {
            live = false;
        };
    }, [path]);

    if (icon && !broken) {
        return (
            <img
                src={icon}
                alt=""
                draggable={false}
                onError={setBroken}
                className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)}
            />
        );
    }

    const letter = (name.trim()[0] ?? "?").toUpperCase();
    return (
        <span
            aria-hidden="true"
            className={cn(
                "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border",
                "font-mono text-[9px] leading-none font-medium",
                selected ? "border-muted/60 text-text" : "border-current/40",
                className
            )}
        >
            {letter}
        </span>
    );
}
