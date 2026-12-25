/** Compares the pages of a document with the ones Word gave it (tests/docx-corpus/reference). */
export interface WordParagraph { i: number; page: number; y?: number; text: string; lines?: number[] | null }
export interface WordReference { pages: number; paragraphs: WordParagraph[] }
export interface Paragraph { text: string; page: number; y: number; table: boolean }

export interface Comparison {
  matched: number;
  /** Paragraphs that start on another page than in Word. */
  wrong: { word: WordParagraph; got: Paragraph }[];
  /** Largest vertical difference between paragraphs on the same page, points. */
  drift: number;
}

const START = 12;
const clean = (text: string) => text.replace(/[\s\uFFFC/]+/g, " ").trim().slice(0, START);
const same = (a: string, b: string) => a.length > 0 && (a === b || (a.length >= 5 && b.startsWith(a)) || (b.length >= 5 && a.startsWith(b)));

/** Pairs paragraphs in order; either side may have some that the other lacks. */
export function compare(reference: WordReference, got: Paragraph[]): Comparison {
  const word = reference.paragraphs.filter((paragraph) => clean(paragraph.text));
  const mine = got.filter((paragraph) => clean(paragraph.text));
  const a = word.map(({ text }) => clean(text));
  const b = mine.map(({ text }) => clean(text));
  // Longest common subsequence near the diagonal.
  const BAND = 400;
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    const middle = Math.round((i * b.length) / a.length);
    for (let j = Math.min(b.length - 1, middle + BAND); j >= Math.max(0, middle - BAND); j -= 1) {
      best[i * width + j] = same(a[i], b[j])
        ? best[(i + 1) * width + j + 1] + 1
        : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  const result: Comparison = { matched: 0, wrong: [], drift: 0 };
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (same(a[i], b[j])) {
      result.matched += 1;
      const { page, y } = word[i];
      if (page !== mine[j].page) result.wrong.push({ word: word[i], got: mine[j] });
      else if (y !== undefined && Math.abs(mine[j].y - y) > Math.abs(result.drift)) result.drift = mine[j].y - y;
      i += 1;
      j += 1;
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i += 1;
    else j += 1;
  }
  return result;
}
