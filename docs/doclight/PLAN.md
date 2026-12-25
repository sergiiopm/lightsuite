# Doclight 1.0 — product plan

A Word-class local document editor for Windows that starts instantly. Part of
Lightsuite with Sheetlight and Slidelight: three separate apps, one repository.
MIT. UI in Spanish and English.

## Who it is for
1. Editing Word files made by someone else and returning them undamaged
2. Reports and proposals: cover, images, tables, contents, PDF
3. Contracts that go back and forth with comments and tracked changes
4. Quick notes and text, including Markdown

## Principles
- **Never damage a file.** Whatever Doclight does not understand is kept
  byte for byte. An untouched document saved back is equivalent to the original.
- **Light.** Targets below are acceptance criteria.
- **One contextual bar.** The bar shows tools for what is selected; everything
  is reachable from the command palette (Ctrl+K). Links move to Ctrl+Shift+K.
- **Quiet motion.** Nothing triggered from the keyboard is animated.

## Targets
| Metric | Target |
|---|---|
| Installer | < 10 MB |
| Cold start to typing | < 1 s |
| Open a 300-page .docx | < 2 s to first page |
| Typing latency at 300 pages | < 16 ms per key, p95 |
| Idle memory (app plus WebView) | measured, then budgeted |

## 1.0 scope
- **Text:** fonts, sizes, colors, highlight, case, spacing, super/subscript
- **Paragraphs:** styles (edit and create), alignment, indents, spacing, tabs,
  borders, shading, multilevel lists
- **Pages:** real pages, sizes, margins, orientation, sections, breaks,
  headers, footers, page numbers, columns
- **Objects:** tables (merge, styles, repeat header), images (crop, wrap),
  shapes and text boxes, equations
- **References:** table of contents, footnotes, endnotes, captions, cross
  references, bookmarks
- **Review:** comments with replies, tracked changes, spelling, word count
- **Mailings:** mail merge from .xlsx and .csv
- **Files:** .docx, .md, .txt, PDF export, print, templates, autosave, recovery

## Not in 1.0
Macros, cloud, accounts, live co-authoring, SmartArt editing (preserved).

## Known risk
Page breaks identical to Word in every document are not achievable; common
documents must match, and any mismatch must never affect the saved file.

## Phases
1. Contract, .docx engine, editor schema, pagination, QA against Word, design mockup
2. Interface on the approved design; tables, images, headers, footnotes
3. Review, equations, shapes, mail merge, PDF
4. Hardening on real files, performance, installer, beta
