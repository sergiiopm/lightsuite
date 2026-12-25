# QA handoff, 25 December 2026, 01:57

Owner of `tests/docx-corpus/**` and `tools/word-qa/**`. Read
`tools/word-qa/README.md` first: commands, formats and the rules for sharing the
PC with the user's own Word.

## Done
- **Corpus**: 46 files made by Word (42 by feature, contract, proposal, 20-page
  report, 309-page report of 95 KB), generator and `manifest.json`. Anonymous,
  checked for personal data.
- **Reference**: `tests/docx-corpus/reference/*.json` for all 46, and the paragraph
  count matches the XML in every file. The 309-page file has no `y` or `lines`.
- **`roundtrip`** (plain, `--edited`, `--no-word`), **`xmldiff`**, **`layout`**,
  **`selftest`**, **`cleanup`**, all through `tools/word-qa/qa.ps1`.
- **Findings** for the engine in `tools/word-qa/FINDINGS.md`.

## Results
- Plain: 46 of 46 identical in lint, XML, Word and page images.
- Edited: 46 of 46 open in Word and have identical page images. XML differs in 16
  files, explained in FINDINGS.
- `selftest`: 11 pass, 3 need `--word`. Those 3 passed before the last change to
  `snapshot`, and have not run since.
- `layout`: only checked against the references themselves. Doclight does not
  export its layout JSON yet.

The counts come from the stored output of the last two full runs, compared again
with the final noise filter. No full run has used the final code from start to end.

## Half done
- `tools/word-qa/wordqa/structure.py`, `diff_flat`: with `--edited`, file 60 reports
  hundreds of differences in its contents table. Text and images are equal, so
  the likely cause is ours: lost paragraph ids make every paragraph look changed
  and the pairing slips. Unconfirmed. Drop the `VOLATILE` attributes in
  `normalise` before comparing instead of filtering the result.
- `tools/word-qa/wordqa/engine.py`, `untouch`: now restores `xml:space` where the
  typed character hid a trailing space. That false alarm showed in files 26 and
  40. Tested alone, not yet through Word.
- `normalise` ignores `xml:space`, so a real loss of it is only seen by Word.

## Next steps
1. `qa.ps1 selftest --word`, then `qa.ps1 roundtrip` and `qa.ps1 roundtrip --edited`.
   The last edited run took 114 s with 46 files. Expect a clean plain pass.
2. Fix the pairing above and make `xml:space` count, with a self test for each.
3. Have the layout owner export JSON in the README's layout format from
   Playwright, then run `qa.ps1 layout <folder>`.
4. Rerun after each engine change and update FINDINGS.

`qa.ps1` itself has not been run; every command was run as
`.venv/Scripts/python -m wordqa ...` from `tools/word-qa`.

## Word processes
All instances started by QA are closed, `.work/pids` is empty. A hidden
`WINWORD.EXE` with pid 55428, started at 01:15:28, was still open. It is not in
QA's records, so it was left alone.
