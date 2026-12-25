# QA handoff, 25 December 2026

Owner of `tests/docx-corpus/**` and `tools/word-qa/**`. Read
`tools/word-qa/README.md` first: commands, formats and the rules for sharing the
PC with the user's own Word.

## Done
- Corpus of 46 files made by Word, with its generator, manifest and reference.
- `roundtrip`, `editor`, `equations`, `layout`, `xmldiff`, `selftest`, `cleanup`,
  all through `tools/word-qa/qa.ps1`.
- `editor` covers nine groups: basic edits, headers and notes, tables, objects,
  comments, tracked changes, what the dialogs and mail merge write, paste, and the real
  Windows app.

## Results
In `tools/word-qa/FINDINGS.md`. Of 18 findings only part of 9 is open. Paste is 9 of 16.

## Next steps
1. The full final pass, when the engine stops changing: `roundtrip`, `roundtrip --edited`,
   every group of `editor` and `equations`. Pin a commit in a worktree, build the app there
   (README, The real app), and update the summary of FINDINGS.
2. In the app, more dialogs and paste with a clipboard of its own (`DOCLIGHT_OWN_CLIPBOARD`).
3. Paste a selection instead of a whole document.

## Word processes
Every Word QA starts is recorded in `.work/pids` while it lives, and in
`.work/word-history.log` for good, so its owner can be told later. `cleanup`
closes the recorded ones.

Two automated Words, 41156 and 49612, started at 10:51:58 and 10:55:09 on 25 December,
are not in the records and were left running. QA had its own runs at that time, before the
history existed, so they may be ours.
