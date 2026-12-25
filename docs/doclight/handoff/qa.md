# QA handoff, 25 December 2026, morning

Owner of `tests/docx-corpus/**` and `tools/word-qa/**`. Read
`tools/word-qa/README.md` first: commands, formats and the rules for sharing the
PC with the user's own Word.

## Done
- Corpus of 46 files made by Word, with its generator, manifest and reference.
- `roundtrip`, `editor`, `equations`, `layout`, `xmldiff`, `selftest`, `cleanup`,
  all through `tools/word-qa/qa.ps1`.
- `structure.py` counts a lost `xml:space`, and lost paragraph ids no longer shift
  the pairing. Both have a self test.

## Results with the final code
- `selftest --word`, run through `qa.ps1`: 18 of 18.
- `roundtrip`: 46 of 46 identical. `roundtrip --edited`: 30 of 46, all open in Word
  and look the same.
- `editor`: no edit changed the content of another paragraph. Details, causes and
  owners in `tools/word-qa/FINDINGS.md`.
- `equations`: Word opens all 60, inline and display. Two real losses with special
  alphabets, both in the equation feature.

## Next steps
1. Rerun `editor` and `equations` after each fix in FINDINGS.
2. Add edits inside headers, notes and text boxes, and paste.
3. Run the same test through the app's own open and save once it is wired.
4. `layout` was only checked against the references. It needs the layout owner to
   export JSON in the README's format.

## Word processes
One Word outlived its worker in a run with three at once. It was ours, closed with
`cleanup`, and `worker.py` now checks again on closing. The exact cause is unknown.
No Word started by QA is left and `.work/pids` is empty.
