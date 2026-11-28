import { useEffect, useState } from "react";

/** State that goes back to `initial` `ms` after it's set to anything else. */
export function useAutoReset<T>(initial: T, ms: number) {
    const [value, setValue] = useState(initial);
    useEffect(() => {
        if (value === initial) return;
        const timer = setTimeout(() => setValue(initial), ms);
        return () => clearTimeout(timer);
    }, [value, initial, ms]);
    return [value, setValue] as const;
}
