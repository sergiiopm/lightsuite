# Doclight architecture

## 1. Decisions
- **.docx is read and written in Rust** (`crates/docx`), a pure library with no
  Tauri dependency. The original package stays in memory; saving patches it.
  mammoth, docx and jszip go away once it is wired.
- **ProseMirror through Tiptap stays**, with a schema shaped like
  WordprocessingML: flat paragraphs carrying a style id and list reference. No
  nested lists, no heading node. Mapping to and from Word is then direct.
- **Pages are DOM.** Pagination measures the laid-out text and inserts
  non-document spacers at page breaks. A canvas renderer was rejected: it would
  mean rebuilding caret, IME, spelling and accessibility.

## 2. Boundaries
| Path | Owns |
|---|---|
| `crates/docx` | package, reader, writer, preservation, `docx2json` / `json2docx` CLIs |
| `apps/doclight/src/model` | `document.ts`, the contract |
| `apps/doclight/src/editor` | schema, commands, style resolution to CSS, numbering |
| `apps/doclight/src/layout` | pagination, page chrome |
| `apps/doclight/src/components` | interface |
| `tests/docx-corpus`, `tools/word-qa` | generated files, comparison with Word |

Tauri commands, wired in phase 2: `docx_open(path)`, `docx_new()`,
`docx_save(id, path, body, parts)`, `docx_media(id, mediaId)`,
`docx_add_media(id, bytes)`, `docx_copy_parts(from, to, ids)`, `docx_hold_copied(id)`, `docx_close(id)`.

## 3. Schema
All paragraph and run attributes hold **direct formatting only**; absent (null)
means inherited. Names and units match `ParagraphProps` / `RunProps`.

### Blocks
- `doc`: `block+`
- `paragraph`: `inline*`. attrs: `styleId`, every `ParagraphProps` key,
  `markRun` (RunProps of the paragraph mark), `sectionId` (this paragraph ends
  that section), `rawPPr`, `change` (`ParagraphChange`). In the attribute,
  `numbering` null is inherited and `{numId:"0"}` removes the inherited one
- `table`: `tableRow+`. attrs: `rawTblGridChange`, `styleId`, `grid` (twips[]), `width`
  `{value,type:"dxa"|"pct"|"auto"}`, `align`, `indent`, `layout`, `borders`,
  `cellMargins`, `look` (string[] of enabled regions), `rawTblPr`
- `tableRow`: `tableCell+`. attrs: `height {value,rule}`, `header`,
  `cantSplit`, `rawTrPr`, `change` (`RowChange`), `lock` (`ControlLock`, read only), `controls`
- `tableCell`: `block+`. attrs: `colspan`, `rowspan`, `colwidth` (px[], as
  prosemirror-tables expects; the engine writes the width from it only when it
  differs from `width`), `width` (twips), `borders`, `shading`, `margins`,
  `vAlign`, `rawTcPr`, `lock` (`ControlLock`, read only), `controls`
- `rawBlock` (atom): `xml`, `label`, `text`, `links`. Anything unknown at block level
- `sdtBlock`: `block+`. attrs: `rawSdtPr`, `kind` ("toc" or null),
  `instr` (field code when Doclight generated the contents and `rawSdtPr` is null)

### Inline
- `text`
- `tab`, `hardBreak`, `pageBreak`, `columnBreak`, `noBreakHyphen`, `softHyphen`
- `image` (atom): `mediaId`, `width`, `height` (EMU), `alt`, `crop {l,t,r,b}` in
  1/1000 %, `rotation`, `anchor` (null when inline; else `{wrap, hRel, hOffset,
  hAlign, vRel, vOffset, vAlign, behind, dist}`), `raw`, `links`
- `shape` (atom): `geometry`, `width`, `height`, `fill`, `stroke`, `anchor`,
  `textDoc` (doc JSON or null), `textColor`, `fit` (the room around the text of a shape that Word makes as tall as its text, or null) and `textAnchor` (`middle`, `bottom` or null; read
  from the file for the text without a color of its own, never written), `raw`, `links`
- `math` (atom): `omml`, `display`
- `field`: `inline*`. attrs: `instr`, `kind` (page, numPages, toc, ref, date,
  mergeField, other), `dirty`, `raw`
- `footnoteRef`, `endnoteRef` (atoms): `noteId`, `customMark`
- `bookmarkStart`, `bookmarkEnd` (atoms): `id`, `name`
- `rawInline` (atom): `xml`, `label`, `text`, `links`. In the attribute
  `links` each relationship named in the kept XML has what it leads to: the name
  of a part, or `external <type> <address>`. The XML itself never changes. What
  goes to another document gets the names that `docx_copy_parts` gives, and the
  writer makes the relationships

### Marks
`bold`, `italic`, `strike`, `doubleStrike`, `caps`, `smallCaps`, `hidden` each
have `{on: boolean}` because Word can switch off a style's formatting.
`underline {style,color}`, `color {value}`, `highlight {value}`,
`shading {value}`, `font {name}`, `size {value}`, `vertAlign {value}`,
`letterSpacing {value}`, `lang {value}`, `charStyle {styleId}`,
`link {href, anchor, tooltip}`, `comment {id}` (several may overlap),
`insertion` / `deletion` / `formatChange` `{id, author, date, raw}`
(`formatChange` also has `before`: RunProps plus `charStyle`, the direct
formatting before the change; the reader fills it so it can be rejected),
`rawRPr {xml}` for unknown run properties.

## 4. Preservation
1. Every unknown child of a known properties element goes to its `raw*`
   attribute and is written back in schema order.
2. Unknown content becomes `rawBlock` or `rawInline` and is written verbatim.
3. Parts Doclight does not edit are copied unchanged. Styles, numbering and
   sections are patched only where `dirty`.
4. A `raw` attribute on a known object is the source of truth until the user
   changes that object; the writer then patches it instead of rebuilding it.
5. Relationship ids inside raw XML stay valid because existing relationships
   are never renumbered.

## 5. Rules for contributors
- Contract changes are additive and made in TS and Rust together.
- Edit only the paths you own; one checkout is shared, so commit with explicit
  paths and never use `git add -A`, stash, reset or branch switches.
- UI text goes through the i18n catalog (es, en). Code and docs in English.
- Never open visible windows. Word automation runs hidden and quits.
