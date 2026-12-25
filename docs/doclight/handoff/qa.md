# QA handoff, 25 December 2026

Owner of `tests/docx-corpus/**` and `tools/word-qa/**`. Read
`tools/word-qa/README.md` first: commands, formats and the rules for sharing the
PC with the user's own Word.

## Done
- Corpus of 51 files made by Word, with its generator, manifest and reference.
- `roundtrip`, `editor`, `equations`, `layout`, `xmldiff`, `selftest`, `cleanup`,
  all through `tools/word-qa/qa.ps1`.
- `editor` covers basic edits, headers and notes, tables, objects,
  comments, tracked changes, what the dialogs and mail merge write, paste, and the real
  Windows app, its PDF and its clipboard included.

## Results
Full pass on 1.0.0-beta.2, commit 1436aa6, in `tools/word-qa/FINDINGS.md`. The docx is safe in
51 of 51 files. Open are 19, exporting to PDF and printing wait for ever when a picture
is far from the screen. 20, charts and shapes are grey boxes in the PDF. 21, copying a whole
document to another loses its charts without a word. 22 to 24 are minor.

## Next steps
1. When 19 and 21 are fixed, repeat `editor 17 18 28 41 43 51 52 --edits app-pdf` and, with
   `QA_JOBS=1`, `editor 35 36 37 38 51 --edits app-copy-all` with the new exe.
2. Paste a selection instead of a whole document.
3. The next full pass takes about two hours with `QA_JOBS=2`. Pin the commit in a worktree with its own
   `npm ci`, build `hidden.exe` there and point `DOCLIGHT_EXE` to the candidate.

## Word processes
Every Word QA starts is recorded in `.work/pids` while it lives, and in
`.work/word-history.log` for good, so its owner can be told later. `cleanup`
closes the recorded ones.

Two automated Words, 41156 and 49612, started at 10:51:58 and 10:55:09 on 25 December,
are not in the records and were left running. QA had its own runs at that time, before the
history existed, so they may be ours.
