import { create } from "zustand";
import { CURRENT_VERSION, RELEASES } from "./releases";

const SEEN_KEY = "vespcode.patchNotesSeen";

/** Whether this version has notes the user hasn't opened yet. */
const hasUnseen = () =>
    RELEASES.some((r) => r.version === CURRENT_VERSION) && localStorage.getItem(SEEN_KEY) !== CURRENT_VERSION;

type PatchNotesState = {
    isOpen: boolean;
    /** The dock's `?` wears a dot until this version's notes are opened. */
    unseen: boolean;
    open: () => void;
    close: () => void;
};

export const usePatchNotesStore = create<PatchNotesState>((set) => ({
    isOpen: false,
    unseen: hasUnseen(),
    open: () => {
        localStorage.setItem(SEEN_KEY, CURRENT_VERSION);
        set({ isOpen: true, unseen: false });
    },
    close: () => set({ isOpen: false })
}));
