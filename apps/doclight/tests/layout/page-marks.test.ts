// @vitest-environment node
/** Page borders and line numbers against the PDF Word makes of the same file. */
import { describe, expect, it } from "vitest";
import { marksOf } from "@/layout/page-marks";
import type { Section } from "@/model/document";
import { cli, corpusFiles } from "./corpus";
import { browserSuite } from "./suite";

const { page, keys, frame } = browserSuite();
const NAME = "47-page-borders-line-numbers-en";

/** Of Word's PDF, in points: how many numbers, the first and the last, their baselines, and where they end. */
const NUMBERS: Record<number, { count: number; first: [string, number, number]; last: [string, number, number] } | null> = {
  1: { count: 26, first: ["1", 107.8, 52.7], last: ["26", 724.8, 52.7] },
  2: { count: 18, first: ["1", 81.2, 52.7], last: ["18", 359.7, 52.7] },
  3: { count: 8, first: ["20", 120.6, 34.7], last: ["55", 691.9, 34.7] },
  4: { count: 2, first: ["60", 81.2, 34.7], last: ["65", 161.8, 34.7] },
  5: { count: 44, first: ["10", 99.9, 61.7], last: ["96", 744.5, 306.3] },
  6: { count: 29, first: ["98", 81.2, 61.7], last: ["154", 248.7, 306.3] },
  7: null, 8: null, 9: null,
};
/** Outer edges of the border: left, top, right, bottom. */
const BORDERS: Record<number, [number, number, number, number] | null> = {
  1: [24, 24, 571.4, 818], 2: [24, 24, 571.4, 818], 3: [60.5, 25.1, 534.8, 816.8], 4: [60.5, 25.1, 534.8, 816.8], 5: [15, 15, 580.4, 827],
  6: null, 7: null, 8: [0, 19.9, 595.4, 822.1], 9: null,
};

describe.skipIf(!cli)(cli ? "page borders and line numbers" : "page borders and line numbers, SKIPPED: docx2json is not built", () => {
  it("are where Word puts them, on every page and on paper", { timeout: 30_000 }, async () => {
    const { body, parts } = corpusFiles([NAME])[0].read();
    const { pages, printed } = await page().evaluate(async ([body, parts]) => {
      await harness.open(body, parts);
      const pt = (value: number) => value * 0.75;
      const pages = [];
      for (let number = 1; number <= harness.layout.info.pageCount; number += 1) {
        harness.layout.scrollToPage(number);
        const root = document.querySelector(`.dl-over > .dl-page[data-page="${number}"]`)!;
        const paper = root.getBoundingClientRect();
        const border = root.querySelector(".dl-page-border")?.getBoundingClientRect();
        pages.push({
          numbers: [...root.querySelectorAll(".dl-line-number")].map((line) =>
            [line.textContent, pt(line.getBoundingClientRect().bottom - paper.top), pt(line.querySelector("span")!.getBoundingClientRect().right - paper.left)] as [string, number, number]),
          border: border ? [border.left - paper.left, border.top - paper.top, border.right - paper.left, border.bottom - paper.top].map(pt) : null,
        });
      }
      const printed = [...harness.layout.buildPrint().querySelectorAll(".dl-print-page")].map((sheet) =>
        [sheet.querySelectorAll(".dl-line-number").length, sheet.querySelectorAll(".dl-page-border").length]);
      return { pages, printed };
    }, [body, parts] as const);
    expect(pages.length).toBe(9);
    pages.forEach(({ numbers, border }, index) => {
      const word = NUMBERS[index + 1];
      expect(numbers.length, `numbers of page ${index + 1}`).toBe(word?.count ?? 0);
      if (word) {
        for (const [mine, his] of [[numbers[0], word.first], [numbers.at(-1)!, word.last]]) {
          expect(mine[0]).toBe(his[0]);
          expect(Math.abs(mine[1] - his[1]), `height of number ${his[0]}`).toBeLessThan(1);
          expect(Math.abs(mine[2] - his[2]), `end of number ${his[0]}`).toBeLessThan(0.5);
        }
      }
      const edges = BORDERS[index + 1];
      expect(Boolean(border), `border of page ${index + 1}`).toBe(Boolean(edges));
      edges?.forEach((edge, side) => expect(Math.abs(border![side] - edge), `page ${index + 1}, side ${side}`).toBeLessThan(0.8));
      expect(printed[index]).toEqual([word?.count ?? 0, edges ? 1 : 0]);
    });
  });

  it("follow what is typed, on this page and on the next ones", async () => {
    const { body, parts } = corpusFiles([NAME])[0].read();
    const numbers = (number: number) => page().evaluate((number) => {
      harness.layout.flush();
      harness.layout.scrollToPage(number);
      return [...document.querySelectorAll(`.dl-over > .dl-page[data-page="${number}"] .dl-line-number`)].map((line) => line.textContent);
    }, number);
    await page().evaluate(async ([body, parts]) => {
      await harness.open(body, parts);
      const { editor } = harness;
      editor.commands.focus("start");
    }, [body, parts] as const);
    const before = await numbers(4);
    expect(before).toEqual(["60", "65"]);
    expect((await numbers(1)).length).toBe(26);
    // Section 2 goes on counting from section 1, where the page has room for two lines more.
    await page().evaluate(() => {
      const { editor } = harness;
      let at = 0;
      editor.state.doc.forEach((node, pos) => { if (!at && node.attrs.sectionId) at = pos; });
      editor.commands.setTextSelection(at - 1);
      // The command for the focus waits for a frame, and a key before that is lost.
      harness.view.focus();
    });
    await keys("Enter", "Enter");
    await frame();
    expect((await numbers(2)).at(-1)).toBe("20");
    expect((await numbers(4))[0]).toBe("65");
    expect((await numbers(3))[0]).toBe("25");
  });
});

describe("the XML of a section", () => {
  const marks = (raw: string) => marksOf({ raw } as Section);
  it("reads borders and numbers", () => {
    expect(marks('<w:pgBorders w:display="notFirstPage"><w:top w:val="double" w:sz="12" w:space="6" w:color="2E74B5" w:shadow="1"/><w:left w:val="nil"/></w:pgBorders><w:lnNumType w:countBy="5" w:distance="720" w:restart="continuous"/>'))
      .toEqual({
        borders: { fromPage: false, display: "notFirstPage", sides: { top: { style: "double", size: 12, space: 6, color: "2E74B5", shadow: true } } },
        numbers: { every: 5, start: 0, distance: 48, restart: "continuous" }, pictures: false,
      });
  });
  it("leaves pictures and what says nothing", () => {
    expect(marks('<w:pgBorders><w:top w:val="apples" w:sz="20" w:space="24"/></w:pgBorders><w:lnNumType w:start="3"/>')).toEqual({ borders: null, numbers: null, pictures: true });
    expect(marksOf(undefined)).toEqual({ borders: null, numbers: null, pictures: false });
  });
});
