# Editor core

The Word-class editor without an interface: schema, styles, numbering, commands, queries, tracked changes, clipboard and conversion. Built on Tiptap 3 and ProseMirror. The document model is `src/model/document.ts`; import everything from `@/editor/core`.

```ts
const editor = new Editor({
  element,
  ...createDoclightEditorOptions(body, {
    parts,
    author: () => settings.author,
    resolveMedia: (id) => urls.get(id) ?? null,
    resolveDrawing: ({ xml, label, links }) => drawings.get(xml, links), // Drawing, null or a promise
    addMedia, onOpenLink, onOpenNote, onEditLink, onPartsChange,
    autoCorrect: () => settings.autoCorrect, // Partial<AutoCorrect> or false; without it, AUTO_CORRECT
  }),
});

run(editor, toggleRun("bold"));
run(editor, batch(setParagraphStyle("Heading1"), setParagraph({ align: "center" })));
const enabled = can(editor, mergeCells);
```

`createDoclightEditorOptions` turns off the Tiptap core extensions it replaces. One of them walks the whole document after every change, so do not turn it back on.

## How it works

- **Clicks.** A click on what is not text goes to the nearest line of the same page (`plugins/clicks.ts`), also one in a header or a footer, which open with two. Notes answer on their own. The `ignoreMutation` of a node view has to let `selection` through, or a click inside it is lost.
- **Parts.** Styles, lists, notes, comments and sections live in a plugin (`getParts(state)`) and change through `setPart`, a ProseMirror step. Undo covers text and parts together. `replaceParts` changes them without an undo entry.
- **Styles.** Named styles are a generated stylesheet and only direct formatting is inline. Changing a style never touches the document. The cascade is defaults, table style, style chain, numbering, direct formatting.
- **Structure.** List labels, note numbers, table regions and contextual spacing are decorations, never text. They are cached per top-level block, and typing only looks at the block that changed (`plugins/structure.ts`, `plugins/block-decorations.ts`).
- **Keys.** Plain characters are written to the document directly (`directTextPlugin`). Composition (IME) goes through the browser.
- **Content controls.** One in a line is two `rawInline` markers around its text, and `plugins/controls.ts` repairs the pair after any edit. To delete a selection in a new command use `clearSelection(tr)`, which keeps controls around paragraphs whole and does not mix the text of fields with what is around them.
- **Pairs.** `plugins/pairs.ts` does the same for the two ends of bookmarks and of fields across paragraphs.
- **Locks.** A change that touches a locked control (`w:lock`) is refused whole, as in Word, and `onLocked` is called. A command that changes many places uses `lockTest(doc)` to skip the locked ones. The `skipLocks` and `skipTracking` metas pass, and so does undo.
- **Tracked changes.** With `settings.trackChanges` on, each transaction is rewritten before it is applied (`track/rewrite.ts`), so commands need no code of their own. Use the `skipTracking` meta to avoid it.
- **Drawings.** What the document keeps as XML, such as charts, is drawn by `resolveDrawing` (`views/drawing.ts`), and without it a grey box says what it is. The HTML goes in a shadow tree, so its classes and ids do not meet those of the page, and is never part of the document. It is already turned and cropped, and takes the size that the document gives. An empty `[data-lacks]` box gets the label. `objectName` gives the label in the language of the interface. A screen reader gets the description of the object, its title, or its kind and its text.
- **Dark page.** Document colors are drawn with `light-dark()`: `inkCss` for text and lines, `paperCss` for fills. They follow the CSS `color-scheme` of the page. A white page inside a dark interface needs `color-scheme: light` on the editor.

## Saving

```ts
const body = editor.getJSON();
const parts = partsForSaving(editor.state);
```

Deleted notes and comments stay in the editor's parts so undo can bring them back. `partsForSaving` leaves them out, except those that already had no place in the text when the file was opened.

## What is in it

| For | Use |
| --- | --- |
| Text | `setRun`, `toggleRun`, `stepFontSize`, `changeCase`, `setCharacterStyle`, `clearRunFormatting` |
| Paragraphs and styles | `setParagraph`, `stepIndent`, `setParagraphStyle`, `createStyle`, `modifyStyle`, `updateStyleToSelection`, `copyFormat`, `pasteFormat`, `clearFormatting` |
| Lists | `toggleList`, `applyList`, `changeListLevel`, `restartNumbering`, `continueNumbering`, `modifyListLevel` |
| Tables | `insertTable`, `addRow`, `addColumn`, `deleteRow`, `mergeCells`, `splitCell`, `setCells`, `setCellBorders`, `setTableStyle`, `toggleTableRegion`, `setColumnWidth` |
| Objects | `insertImage`, `insertShape`, `insertMath`, `setObject`, `resizeObject`, `setWrap` |
| References | `setLink`, `insertBookmark`, `wrapBookmark`, `insertNote`, `insertField`, `updateFields`, `insertToc`, `insertCaption` |
| Sections | `insertPageBreak`, `insertColumnBreak`, `insertSectionBreak`, `setSection`, `setOrientation` |
| Review | `setTrackChanges`, `getChanges`, `acceptChange`, `rejectAllChanges`, `addComment`, `replyToComment`, `getCommentThreads` |
| Search | `setFindQuery`, `getFind`, `findNext`, `replaceCurrent`, `replaceAll` |
| Toolbar | `getFormatting` (with `"mixed"`), `getContext`, `getOutline`, `getDocumentCounts` |
| Conversion | `markdownToDocument`, `blocksToMarkdown`, `htmlToBlocks`, `blocksToHtml`, `textToDocument`, `blocksToText`, `ommlToMathml` |

`insertCaption(label, text, position)` works from inside a table and puts the caption outside, above it by default. `wrapBookmark(tr, name, from, to)` adds a bookmark to a transaction and returns its id.

## Things to know

- Tiptap emits no `update` when only the parts change. Listen to `transaction` or use `onPartsChange`.
- Undo groups edits made within 500 ms. An automatic correction is always a step of its own.
- A new object leaves the cursor after it, not selected.
- Not tracked: formatting of the paragraph mark, adding or removing columns, merging cells, and edits across a shape border.
- An imported format change can only be rejected if the reader filled `formatChange.before`.
- Not drawn: horizontal text scaling, frames other than drop caps, diagonal cell borders. They are kept in the file.
- Charts, diagrams and embedded objects show a box with their size and kind.
- Anchored objects are placed approximately without the page view.
- Pasted remote images are not downloaded, because that would tell the site about the paste.

## Tests

```
npx vitest run tests/editor                          # units and headless Chromium
npx tsc --noEmit -p tests/editor
node tests/editor/browser/latency.ts plain|pages 300 # processor time per key
```
