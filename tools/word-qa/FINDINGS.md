# Findings for the .docx engine

From `qa roundtrip` and `qa roundtrip --edited` on 25 December 2026, over 46
files, with `crates/docx` as built that night (after commit 3ffcc50). Kept by QA;
`crates/docx` is not edited from here.

**Untouched documents: no defects.** Every part of all 46 files is structurally
identical, Word opens them all without repair, and Word's text, formatting,
comments, revisions, headers, page counts and PDF pages match.

**Edited in every paragraph: Word opens all 46**, and no PDF page looks different.
The XML differs as follows, most important first.

1. **Moved text is written as deleted text.** Inside `w:moveFrom` the engine
   writes `w:delText`; Word writes `w:t`. File 32. Word accepted it, but other
   readers may lose the text.
2. **A deletion inside an insertion splits the insertion in two with the same
   `w:id`.** `<w:ins 0>a<w:del 1>b</w:del></w:ins>` becomes two `w:ins` with id 0.
   Reuse of the id is the problem, the split is not. File 31.
3. **`w:moveFromRangeEnd` and `w:moveToRangeEnd` go from between paragraphs to
   inside the next paragraph.** File 32. Harmless in Word.
4. **`w:bCs`, `w:iCs` and `w:szCs` are added** wherever `w:b`, `w:i` or `w:sz`
   were alone. It changes right-to-left and complex-script text, which was not
   bold or resized before. Files 01, 02, 12, 16, 23, 28, 33, 35, 41, 50.
5. **The run that ends a field loses its `w:rPr`**, for example `w:noProof` in each
   table of contents entry. Files 25, 51, 52, 60. Cosmetic.
6. **`w:fldSimple` comes back as a complex field** as Word reads it. Files 19, 25,
   26, 50, 52. Equivalent.
7. **Bookmarks at the start of a hyperlink move out of it.** File 60, six of them.
8. An edited paragraph loses `w14:paraId` and `w14:textId`. Legal, and ignored by
   the check; ids that link comments are kept.
