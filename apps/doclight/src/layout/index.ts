/** Page layout of the editor. See README.md for how it works and how to use it. */
export { marksOf } from "./page-marks";
export { isWatermarkDrawn } from "./floating";
export { getLayout, pagination, paginationKey, printPages, type PaginationConfig } from "./plugin";
export { WORD_RESOLUTION } from "./print-pictures";
export type { LayoutEngine } from "./engine";
export type { LayoutInfo, NoteKind, NoteRequest, PageInfo, PaginationOptions, StoryEditRequest, ViewMode } from "./types";
export { fillFields } from "./stories";
export type { StoryContext, StoryRenderer } from "./stories";
export { formatPageNumber, pageGeometry, resolveStory, type PageGeometry, type StoryKind, type Variant } from "./geometry";
