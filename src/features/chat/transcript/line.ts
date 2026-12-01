/**
 * The classes of a line in a tool group (`ToolGroup`): a small muted icon, a
 * quiet verb, a bright target. Two solid tones, no faded greys, so a line
 * reads at a glance; code (a command, a pattern) in the code font,
 * everything else in words.
 */

export const panelTransition =
    "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-ending-style:h-0 data-starting-style:h-0";

/** A line in a group: its icon, then words. */
export const lineClassName = "group/item flex h-[26px] w-full compact:h-[22px] min-w-0 items-center gap-2 text-left text-[13px]";

/** What a line opens onto, under its words (past the 14px icon and its gap). */
export const lineBodyClassName = "pl-[22px]";

/** A line's verb: quiet. */
export const verbClassName = "shrink-0 text-muted";

/** What the verb acted on: the line's bright part. */
export const targetClassName = "min-w-0 truncate text-text/90 transition-colors group-hover/item:text-text";

/** A target that is code (a command, a pattern): in the code font. */
export const codeTargetClassName = `${targetClassName} font-mono text-[12.5px]`;

/** A thought's preview: words, not something acted on, so as quiet as a verb. */
export const softTargetClassName = "min-w-0 truncate text-muted transition-colors group-hover/item:text-text/90";

/** A label that says what a call was for (a command's description): quiet as a verb, cut short after its command is. */
export const descriptionClassName = "min-w-[3ch] shrink truncate text-muted";

/** What a description was carried out with (the command): the first to be cut short. */
export const describedTargetClassName = `${codeTargetClassName} shrink-[4]`;

/** A line's trailing aside: hits, a range, how long it took. */
export const noteClassName = "shrink-0 text-xs text-muted tabular-nums";

/** A soft block under a line: output, a thought, a list. */
export const blockClassName = "mt-0.5 mb-2 overflow-x-auto rounded-[9px] border border-border/80 bg-surface px-3 py-2";
