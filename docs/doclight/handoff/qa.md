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
Pass on 1.0.0-beta.3, commit 6a72813, in `tools/word-qa/FINDINGS.md`. Verdict, hand it over. 19, 21, 22, 24 and
25 are closed. Open is 26, merging cells of a row with changes tracked, and 20 and 23 as known limits.

## Next steps
1. When 26 is fixed, repeat `editor 33 50 --edits app-split`.
2. Compare comments in whole documents copied, which do not go with the text (fault F of `REVIEW-BETA.md`).
3. For a full pass, pin the commit in a worktree with its own `npm ci`, put `hidden.exe` there and point
   `DOCLIGHT_EXE` to the candidate. About two hours with two processes. Use `nice -n 10`.

## Word processes
Every Word QA starts is recorded in `.work/pids` while it lives, and in
`.work/word-history.log` for good, so its owner can be told later. `cleanup`
closes the recorded ones.

Two automated Words, 41156 and 49612, started at 10:51:58 and 10:55:09 on 25 December,
are not in the records and were left running. QA had its own runs at that time, before the
history existed, so they may be ours.
