import { useAutoReset } from "@/lib/useAutoReset";

/**
 * A two-step button: the first press arms it, a second within a few seconds
 * runs `onConfirm`; leaving it disarms.
 */
export function useConfirmPress(onConfirm: () => void) {
    const [armed, setArmed] = useAutoReset(false, 4000);
    return {
        armed,
        onClick: () => {
            if (!armed) return setArmed(true);
            setArmed(false);
            onConfirm();
        },
        onBlur: () => setArmed(false)
    };
}
