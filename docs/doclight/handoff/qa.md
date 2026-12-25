# QA handoff, 25 December 2026

Owner of `tests/docx-corpus/**` and `tools/word-qa/**`. Read
`tools/word-qa/README.md` first: commands, formats and the rules for sharing the
PC with the user's own Word.

## Done
- Corpus of 46 files made by Word, with its generator, manifest and reference.
- `roundtrip`, `editor`, `equations`, `layout`, `xmldiff`, `selftest`, `cleanup`,
  all through `tools/word-qa/qa.ps1`.
- `editor` covers eight groups: basic edits, headers and notes, tables, objects,
  comments, tracked changes, what the dialogs and mail merge write, and paste.

## Results
In `tools/word-qa/FINDINGS.md`, with file, cause and owner. The first two entries
matter most, because Word refuses the saved file.

## Next steps
1. After each fix, rerun its group with the files named in FINDINGS, for example
   `editor 36 37 51 --edits object-copy merge`. A group with every file takes from
   one to five minutes.
2. Run the same through the app's own open and save, and click the real dialogs.
3. Paste a selection instead of a whole document, once images arrive by another format.

## Word processes
Every Word QA starts is recorded in `.work/pids` while it lives, and in
`.work/word-history.log` for good, so its owner can be told later. `cleanup`
closes the recorded ones.

Two automated Words, 41156 and 49612, started at 10:51:58 and 10:55:09 on 25 December,
are not in the records and were left running. QA had its own runs at that time, before the
history existed, so they may be ours.
