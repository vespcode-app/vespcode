/**
 * The classes of a line in a tool group (`ToolGroup`): a small muted icon,
 * the verb in the text colour, what it acted on muted (code and paths in the
 * code font), and what came of it at the line's end.
 */

export const panelTransition =
    "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-150 ease-out data-ending-style:h-0 data-starting-style:h-0";

/** A line in a group: its icon, then words. */
export const lineClassName =
    "group/item flex h-6.5 w-full min-w-0 items-center gap-2.5 text-left text-[13px] compact:h-5.5";

/** What a line opens onto, under its words (past the 14px icon and its gap). */
export const lineBodyClassName = "pl-6";

/** A line's verb: the line's bright part. */
export const verbClassName = "shrink-0 text-text";

/** What the verb acted on: muted, brighter on hover. */
export const targetClassName = "min-w-0 truncate text-muted transition-colors duration-150 group-hover/item:text-text";

/** A target that is code (a command, a pattern, a path): in the code font. */
export const codeTargetClassName = `${targetClassName} font-mono text-xs`;

/** A thought's preview: words, not something acted on, so quieter than a verb. */
export const softTargetClassName = "min-w-0 truncate text-muted transition-colors duration-150 group-hover/item:text-text";

/** A label that says what a call was for (a command's description): bright as a verb, cut short after its command is. */
export const descriptionClassName = "min-w-[3ch] shrink truncate text-text";

/** What a description was carried out with (the command): the first to be cut short. */
export const describedTargetClassName = `${codeTargetClassName} shrink-[4]`;

/** A line's trailing aside: hits, a range, how long it took. */
export const noteClassName = "shrink-0 text-xs text-muted tabular-nums";

/** What came of a line, at its end: counts, hits, a range, how long, a failure. */
export const lineEndClassName = "ml-auto flex shrink-0 items-center gap-2 pl-3 empty:hidden";

/** A block under a line: output, a list. */
export const blockClassName = "mt-0.5 mb-2 overflow-x-auto rounded-lg border border-border/80 bg-surface px-3 py-2";
