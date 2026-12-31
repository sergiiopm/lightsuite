/** Public API of the editor core. See README.md. */
export * from "./schema";
export {
  can, createDoclightEditorOptions, createDoclightExtensions, createStatePlugins, run, type DoclightOptions,
} from "./extension";
export { PartStep, getAt, getParts, partsAfter, partsKey, replaceParts, setAt, setPart, type PartPath } from "./parts";
export { NO_NUMBERING, attrsToParagraphProps, marksToRunProps, runPropsToMarkJson, runPropsToMarks } from "./props";
export * from "./units";
export { mapParts, moveParts, partsOf } from "./media";
export { bringState, bringVersion, keepState, keepVersion, type KeptState, type KeptVersion } from "./carry";

export {
  BUILT_IN_STYLES, createListLevels, createParts, createStyleSheet, type ListKind,
} from "./styles/defaults";
export { StyleResolver, getResolver, isNumbered, mergeParagraph, mergeRun, type ResolvedStyle, type ResolvedTableStyle, type TableContext } from "./styles/resolve";
export { BASE_CSS, documentCss } from "./styles/css";
export { colorCss, inkCss, paperCss } from "./styles/colors";
export { borderCss, paragraphCss, runCss } from "./styles/declarations";
export { clearFontMetrics, fontRatio } from "./styles/fonts";
export { declareFonts, loadFonts, type FontSource } from "./styles/font-faces";
export { usedFonts, type FontUse } from "./styles/used-fonts";
export { formatNumber, labelText } from "./numbering/format";
export { ListCounter, type ListItem } from "./numbering/counter";
export { partsForSaving } from "./plugins/references";
export { structureKey, type StructureState } from "./plugins/structure";

export { SKIP_LOCKS, lockTest } from "./commands/locks";
export { batch, selectedParagraphs, type Command, type ParagraphPatch } from "./commands/util";
export * from "./commands/run";
export * from "./commands/paragraph";
export * from "./commands/lists";
export {
  backspace, deleteForward, enter, insertColumnBreak, insertLineBreak, insertNoBreakHyphen, insertPageBreak, insertSoftHyphen,
  insertTab, shiftTab, splitParagraph, tab,
} from "./commands/editing";
export * from "./commands/tables";
export * from "./commands/insert";
export * from "./commands/comments";
export {
  SKIP_TRACKING, runBefore, shouldTrack, trackTransaction, type RunBefore,
} from "./track/rewrite";
export {
  acceptAllChanges, acceptAtSelection, acceptChange, getChanges, goToChange, rejectAllChanges, rejectAtSelection, rejectChange,
  resolveChanges, setTrackChanges, type ChangeKind, type TrackedChange,
} from "./track/review";
export {
  findMatches, findNext, getFind, replaceAll, replaceCurrent, setFindQuery, textInside, type FindMatch, type FindQuery, type FindState,
} from "./plugins/find";
export * from "./queries";
export { redo, undo } from "@tiptap/pm/history";
export { doclightKeymap, selectAll } from "./plugins/keymap";
export { AUTO_CORRECT, type AutoCorrect, type AutoCorrectOption } from "./plugins/autocorrect";

export {
  insertBlocks, looksLikeMarkdown, pasteHtml, pasteCopied, pasteText, serializeSlice, writeCopied, type ClipboardOptions, type PasteMode,
} from "./clipboard/plugin";
export { PartsBuilder, SOURCE_MEDIA, type Converted } from "./convert/builder";
export { htmlToBlocks, type HtmlImportOptions } from "./convert/html-import";
export { blocksToHtml, type HtmlExportOptions } from "./convert/html-export";
export { blocksToMarkdown, markdownToDocument } from "./convert/markdown";
export { blocksToText, textToBlocks, textToDocument } from "./convert/text";
export { ommlToMathml } from "./views/omml";
export type { MediaResolver } from "./views/image";
export { drawingsReady } from "./views/drawing";
export { shapeSource } from "./views/shape";
export type { Drawing, DrawingResolver, DrawingSource } from "./views/drawing";
