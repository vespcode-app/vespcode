/**
 * Keeps every `shimmer` (index.css) in step: each one's sweep is pinned to
 * the page's clock instead of starting when its element shows up. Rows of
 * work come and go while a turn runs; without this each new one restarts
 * the sweep from its first frame, out of step with the label beside it.
 */
export function syncShimmers() {
    document.addEventListener("animationstart", (event) => {
        if (event.animationName !== "shimmer" || !(event.target instanceof Element)) return;
        for (const animation of event.target.getAnimations()) {
            if (animation instanceof CSSAnimation && animation.animationName === "shimmer") animation.startTime = 0;
        }
    });
}
