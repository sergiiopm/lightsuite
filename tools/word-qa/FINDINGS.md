# Findings

What Doclight loses or changes, judged by Word. Run on 25 December 2026 over the
46 files of the corpus, with the working tree of that morning (after commit
aeef1b6). Kept by QA, which does not edit the engine or the editor.

## Summary

| Check | Result |
|---|---|
| Opened and saved without edits, through the engine or the editor | 46 of 46 the same |
| Typed and undone, bold on and off, paragraph split and joined | 46 of 46 the same |
| One character typed in a paragraph | 45 of 46, only that paragraph changed |
| One character typed in a table cell | 12 of 14 |
| One word made bold | 45 of 46 |
| One paragraph split | 44 of 46 |
| A character in every paragraph, through the editor | 34 of 46 |
| The same through the engine alone, headers, notes and text boxes included | 30 of 46 |
| Equations opened by Word | 60 of 60, inline and display |

Word opened every file, and no page looked different in any comparison of images.
No edit changed the content of another paragraph.

## Losses, most important first

1. **Letters in a special alphabet lose it when Word's equation is read.** Word
   stores ℝ as a plain `R` with `<m:scr m:val="double-struck"/>`, and the same for
   script and fraktur letters. `fromOmml` ignores `m:scr`, so `toLatex` gives `R`,
   and confirming an edit of that equation writes a plain R. An equation nobody
   edits keeps its XML.
   Cause `apps/doclight/src/features/equation/omml.ts`. Owner **editor (equations)**.
   Seen with `\mathbb`, `\mathcal`, `\mathfrak`, `\ell`, `\Re` and `\Im`.
2. **`\mathbf` is lost when Word saves the document.** We write the characters
   𝐱𝐲𝟏. Word draws them bold but saves a plain `xy1` with no style, confirmed with a
   real save. Writing plain letters with `<m:sty m:val="b"/>` should avoid it, not tested.
   Cause `toOmml`. Owner **editor (equations)**.
3. **Splitting a paragraph inside a content control removes the control.** File 39.
   Its start stays in the first paragraph and its end goes to the second, so the
   engine cannot write it. The text stays; the title, tag and placeholder go.
   Word does not allow Enter in this plain-text control.
   Cause, the editor splits between `wrapStart` and `wrapEnd`. Owner **editor**.
4. **An edit beside a tracked move also moves the end mark of the move.**
   `w:moveFromRangeEnd` and `w:moveToRangeEnd` go from between two paragraphs to
   inside the next one. File 32, the only change found outside an edited paragraph.
   Word sees no difference. Owner **engine**.
5. **Bold, italic and size spread to complex scripts.** `w:bCs`, `w:iCs` or `w:szCs`
   are added where only `w:b`, `w:i` or `w:sz` was there. It changes Arabic or Hebrew
   text in the same run. Files 01, 02, 12, 16, 23, 28, 33, 35, 41, 50. Owner **engine**.
6. **Bookmarks at the start of a hyperlink move out of it**, and Word then rewrites
   the link as a HYPERLINK field. File 60, six of them. Owner **engine**.
7. **`w:fldSimple` comes back as a complex field.** Files 19, 25, 26, 50, 52.
   Equivalent in Word. Owner **engine**.
8. **A run that ends a field loses its properties.** File 26, one run. Cosmetic.
   Owner **engine**.

Numbers 5 to 8 happen only in a paragraph that was edited. The editor added no
loss of its own in the "every paragraph" test beyond what the engine loses alone.

An edited paragraph also loses `w14:paraId` and `w14:textId`. That is legal, and
the check ignores it. Ids that link comments are kept.

## Harmless changes Word makes to our equations

It cuts runs at operators, leaves out default characters, and stores `−`, `′` and
`∗` as `-`, `'` and `*`. An equation with nothing in it disappears. `f''` written
with `\prime` reads back as `f^{''}`.

## Fixed since the first report

Deleted text inside `w:moveFrom`, repeated ids of nested revisions, and the
properties of the field ends in files 25, 51, 52 and 60.

## Not covered

- Edits in headers, footers, notes and text boxes through the editor. Only the
  engine is tested there.
- With track changes on (files 31, 33, 50), single edits stay in the file as
  revisions, so only their place is checked, not the rest of the paragraph.
- Bold and Enter are checked for effects outside their paragraph, and by undoing
  them by hand, not for what else they change inside it.
- Paste, images, tables and other commands.
- The app's own open and save. The test uses the same editor setup and the same
  engine, through the command line tools.
- `\ooxml{}` fragments kept from equations we do not understand.
