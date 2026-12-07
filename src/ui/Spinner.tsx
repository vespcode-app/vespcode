import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const sizes = {
    xs: "size-2.5",
    sm: "size-3",
    md: "size-4",
    lg: "size-5",
    xl: "size-8",
} as const;

export type SpinnerSize = keyof typeof sizes;

export type SpinnerMode = "wave" | "breathe";

/** Each dot's delay in seconds, by row and column. */
const delays: Record<SpinnerMode, (row: number, col: number) => number> = {
    // A glow sweeping corner to corner.
    wave: (row, col) => (row + col) * 0.14,
    // The whole grid at once, the corners a beat behind.
    breathe: (row, col) => (row !== 1 && col !== 1 ? 0.25 : 0),
};

const animations: Record<SpinnerMode, string> = {
    wave: "animate-dot-wave",
    breathe: "animate-dot-breathe",
};

export interface SpinnerProps extends ComponentProps<"span"> {
    size?: SpinnerSize;
    /** `wave` while working, `breathe` while waiting on the user. */
    mode?: SpinnerMode;
    label?: string;
}

/**
 * A 3×3 grid of dots fading in a slow pattern: nothing moves or scales, only
 * opacity changes. Dots take `currentColor`. Holds still, half lit, under
 * reduced motion.
 */
export function Spinner({ size = "xs", mode = "wave", label = "Loading", className, ...props }: SpinnerProps) {
    return (
        <span
            role="status"
            aria-label={label}
            className={cn("inline-grid shrink-0 grid-cols-3 grid-rows-3 gap-[15%] text-muted", sizes[size], className)}
            {...props}
        >
            {Array.from({ length: 9 }, (_, i) => (
                <span
                    key={i}
                    className={cn(
                        "rounded-full bg-current motion-reduce:animate-none motion-reduce:opacity-50",
                        animations[mode]
                    )}
                    style={{ animationDelay: `${delays[mode](Math.floor(i / 3), i % 3)}s` }}
                />
            ))}
        </span>
    );
}
