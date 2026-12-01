import { create } from "zustand";

type PaletteState = {
    isOpen: boolean;
    setOpen: (open: boolean) => void;
};

/** On its own, without the palette's items: the keybindings runtime reads it. */
export const usePaletteStore = create<PaletteState>()((set) => ({
    isOpen: false,
    setOpen: (isOpen) => set({ isOpen })
}));
