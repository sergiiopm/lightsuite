# Handoff: pagination layer

State on 2026-12-25, second session. Owner paths: `apps/doclight/src/layout/**`, `apps/doclight/tests/layout/**`.
How it works, API, figures and known gaps are in `apps/doclight/src/layout/README.md`.

## State

All seven priorities are done and committed. 106 of 106 tests pass (about 40 s on a busy PC) and `tsc` is clean.

| Asked for | Result |
| --- | --- |
| Two-column mismatch | Fixed. 27 fuzz seeds clean. Eight run in the tests. |
| Never checked | IME (simulated composition), Ctrl+End, web view, zoom, story editing, mixed paper and tall headers have tests. |
| Table cell at 1.4 s | Not reproduced. Tables that cross pages were laid out twice per key, which is fixed. |
| Notes | `onNoteClick`, `beginNoteEdit`, `endNoteEdit`. |
| Endnotes | Laid out after the text, with pages of their own when needed. |
| Layout JSON | `node tests/layout/tools/export-layout.mjs <folder>`, then `qa.ps1 layout <folder>`. |
| Print | Same pages and same words in every line. A bug that wrapped lines differently in the PDF is fixed. |

From the editor agent:

- Switching tracked changes no longer lays anything out.
- The slow first key came from putting the caret in a hidden block. A jump went from 337 to 14 ms.
- With the new font ratios `50-contract` is exact. 44 of 46 documents now match Word break by break.
- Cell typing: about 7 ms, 14 when a row grows.

## Not checked

- A real input method, a real printer or the print dialog, and WebView2 itself: everything ran in headless Chromium.
- Right-to-left documents beyond the corpus file with one such run.
- Endnotes against Word beyond `24-endnotes-en`, where they fit on the last page.

## Next steps

1. The shell or features can mount an editor in `beginStoryEdit` and `beginNoteEdit`. The mounted editor saves
   with `setStory`, and the layout follows.
2. First opening takes 811 ms to the first page, 503 of them building the editor, not laying out.
3. `04-styles-custom-en`: justified Cambria at 12 pt takes one line more than in Word. Cause not found.
4. Unequal columns, once the contract has widths.
