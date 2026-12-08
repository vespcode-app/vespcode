/** A place in a transcript: the block at the top of the view, and how far (px) the view's top is below its own. */
export type Place = { block: number; offset: number };

/** Where transcripts were left (`TranscriptScroller`), by `id`; one left following its end has none. Gone on restart. */
export const places = new Map<string, Place>();

/** Whether the transcript `id` was left scrolled somewhere other than its end. */
export const hasPlace = (id: string | undefined) => !!id && places.has(id);
