# The three risks, proved

PowerPoint 16 for Windows is the judge in all of them.

## 1. A text that fits as in PowerPoint

**Holds.** Over 90 boxes (4 fonts, 14 to 60 pt, 1 to 10 paragraphs, three line spacings, wide
and narrow) our page chooses the same step of autofit as PowerPoint in 84, and one step
away in the other 6. Letters and lines drawn at the same step take the same height within
2 pt in 75 of 90; the rest wrap one word differently, mostly in Franklin Gothic.

What PowerPoint does, and `apps/slidelight/src/stage/fit.ts` with it:

- Thirteen steps of `fontScale/lnSpcReduction`: 100/0, 100/10, 92.5/10, 92.5/20, then
  7.5 points less each time down to 25/20, which it writes even when the text still spills.
- Shrunk letters are rounded to whole points. A line takes `1.2 × size × (spacing − reduction)`.
- It takes the first step that fits, leaving about 0.6 % of air.

PowerPoint computes this only for a presentation with a window, so the check runs on a
desktop that nobody sees. It keeps the step stored in the file until that text is edited, so what
we save is what is seen there.

    cd tools/pptx-qa && python hidden.py fit.py make 90      # about 1 min
    cd apps/slidelight && node tests/fit/compare.mjs         # 20 s
