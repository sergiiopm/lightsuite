// @vitest-environment node
import { describe, expect, it } from "vitest";
import { browserSuite } from "./suite";

const suite = browserSuite({ permissions: ["clipboard-read", "clipboard-write"] });
const { page, keys, drift, starts, frame } = suite;

/** Text around the caret, as "before|after". */
const around = () => page().evaluate(() => {
  const { $head } = harness.view.state.selection;
  const text = $head.parent.textBetween(0, $head.parent.content.size, "", "\uFFFC");
  return `${text.slice(Math.max(0, $head.parentOffset - 8), $head.parentOffset)}|${text.slice($head.parentOffset, $head.parentOffset + 8)}`;
});
const caret = (text: string, offset = 0) =>
  page().evaluate(({ text, offset }) => harness.caret(harness.posOf(text) + offset), { text, offset });

/** A paragraph of numbered words that goes on from page 1 to page 2. */
const splitParagraph = () => page().evaluate(async () => {
  const { content } = harness;
  const long = Array.from({ length: 400 }, (_, index) => `w${index}x`).join(" ");
  await harness.open(content.doc(...content.lines(45), content.p(long), content.p("After the long one")), content.plainParts());
  const from = harness.layout.pageInfo(2)!.from;
  return { from, word: harness.view.state.doc.textBetween(from, from + 5) };
});

describe("caret across pages", () => {
  it("moves by character and by line through a split paragraph", async () => {
    const { from } = await splitParagraph();
    await page().evaluate((pos) => harness.caret(pos), from - 1);
    await keys("ArrowRight", "ArrowRight");
    expect(await page().evaluate(() => harness.view.state.selection.head)).toBe(from + 1);
    await keys("ArrowLeft", "ArrowLeft");
    expect(await page().evaluate(() => harness.view.state.selection.head)).toBe(from - 1);
    const lineOf = () => page().evaluate(() => {
      const { view, layout } = harness;
      return [layout.pageAt(view.state.selection.head), Math.round(view.coordsAtPos(view.state.selection.head).top)];
    });
    await page().evaluate((pos) => harness.caret(pos), from + 10);
    const below = await lineOf();
    await keys("ArrowUp");
    const above = await lineOf();
    expect(above[0]).toBe(1);
    await keys("ArrowDown");
    expect(await lineOf()).toEqual(below);
  });

  it("goes to both ends of the line next to a break", async () => {
    const { from } = await splitParagraph();
    await page().evaluate((pos) => harness.caret(pos), from + 12);
    await keys("Home");
    expect(await page().evaluate(() => harness.view.state.selection.head)).toBe(from);
    await keys("ArrowUp", "End");
    expect(await page().evaluate(() => harness.view.state.selection.head)).toBeGreaterThanOrEqual(from - 1);
  });
});

describe("spacers stay out of the document", () => {
  it("does not change the document, the undo history or the copied text", async () => {
    await splitParagraph();
    expect(await page().evaluate(() => {
      const before = harness.view.state.doc;
      harness.undo();
      return harness.view.state.doc === before;
    })).toBe(true);
    await page().evaluate(() => harness.view.focus());
    await keys("Control+a", "Control+c");
    const { text, html } = await page().evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return {
        text: await (await item.getType("text/plain")).text(),
        html: await (await item.getType("text/html")).text(),
      };
    });
    expect(text).toContain("Line 45");
    expect(text.replace(/\s+/g, " ")).toContain("w399x After the long one");
    expect(html).not.toMatch(/dl-(?:line-gap|brk|gap|shift|exclusion)/);
  });

  it("undoes one edit at a time", async () => {
    await splitParagraph();
    await caret("w10x");
    await page().keyboard.type("new ");
    await frame();
    await keys("Control+z");
    expect(await around()).toBe("w8x w9x |w10x w11");
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("input method", () => {
  it("composes in a paragraph cut by a page without losing or repeating text", async () => {
    const { from } = await splitParagraph();
    const cdp = await page().context().newCDPSession(page());
    // Before the break, so that the text at the break changes while composing.
    await caret("w20x");
    for (const text of ["に", "にほ", "にほん", "日本"]) {
      await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await frame();
    }
    expect(await page().evaluate(() => harness.view.composing)).toBe(true);
    await cdp.send("Input.insertText", { text: "日本語のとても長い文字列です" });
    await frame();
    expect(await around()).toBe("も長い文字列です|w20x w21");
    const count = await page().evaluate(() => harness.view.state.doc.textContent.split("日本").length - 1);
    expect(count).toBe(1);
    expect(await drift()).toBeLessThan(0.2);
    expect(await page().evaluate(() => harness.layout.pageInfo(2)!.from)).not.toBe(from);
  });

  it("composes on the line right after a break", async () => {
    const { from } = await splitParagraph();
    const cdp = await page().context().newCDPSession(page());
    await page().evaluate((pos) => harness.caret(pos), from + 3);
    for (const text of ["´", "é"]) {
      await cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
      await frame();
    }
    await cdp.send("Input.insertText", { text: "é" });
    await frame();
    expect(await page().evaluate(() => harness.view.state.doc.textContent.split("é").length - 1)).toBe(1);
    expect(await drift()).toBeLessThan(0.2);
  });
});

describe("long documents", () => {
  it("jumps to both ends, also while far blocks are not painted", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      await harness.open(content.doc(...content.lines(1200)), content.plainParts());
      harness.caret(3);
    });
    await frame();
    expect(await page().evaluate(() => harness.view.dom.classList.contains("dl-far"))).toBe(true);
    await keys("Control+End");
    expect(await around()).toBe("ine 1200|");
    await frame();
    const seen = () => page().evaluate(() => {
      const { view } = harness;
      const { top, bottom } = view.coordsAtPos(view.state.selection.head);
      const block = view.domAtPos(view.state.selection.head).node.parentElement!;
      return top >= 0 && bottom <= innerHeight && getComputedStyle(block).visibility === "visible";
    });
    expect(await seen()).toBe(true);
    await page().waitForTimeout(500);
    expect(await seen()).toBe(true);
    await page().keyboard.type("!");
    expect(await around()).toBe("ne 1200!|");
    await keys("Control+Home");
    expect(await around()).toBe("|Line 1");
    await frame();
    expect(await seen()).toBe(true);
    await keys("PageDown", "PageDown");
    await page().waitForTimeout(500);
    expect(await seen()).toBe(true);
    await keys("Control+a");
    expect(await page().evaluate(() => {
      const { from, to } = harness.view.state.selection;
      return [from <= 1, to >= harness.view.state.doc.content.size - 1];
    })).toEqual([true, true]);
  });

  it("types in table cells without laying out more than the pages it changes", async () => {
    await page().evaluate(async () => {
      const { content } = harness;
      const { doc, parts } = content.report(100);
      await harness.open(doc, parts);
      let cell = -1;
      harness.view.state.doc.descendants((node, pos) => {
        if (node.type.name === "tableCell" && pos > harness.view.state.doc.content.size / 2 && cell < 0) cell = pos + 2;
        return cell < 0;
      });
      harness.caret(cell);
    });
    await frame();
    const result = await page().evaluate(async () => {
      const { layout, view } = harness;
      const pages = layout.stats.pagesLaid;
      const times: number[] = [];
      for (let index = 0; index < 60; index += 1) {
        const start = performance.now();
        view.dispatch(view.state.tr.insertText(index % 6 ? "e" : " ").scrollIntoView());
        await null;
        await null;
        void document.body.offsetHeight;
        times.push(performance.now() - start);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      times.sort((a, b) => a - b);
      return { laid: (layout.stats.pagesLaid - pages) / 60, p50: times[30], p95: times[57] };
    });
    console.info("table cell", result);
    expect(result.laid).toBeLessThan(6);
    expect(result.p50).toBeLessThan(100);
    expect(await drift()).toBeLessThan(0.6);
  });
});

it("pastes several pages of text in the middle of a line", async () => {
  await splitParagraph();
  await page().evaluate(() => harness.view.focus());
  await keys("Control+a", "Control+c");
  await caret("Line 20", 7);
  await keys("Control+v");
  expect((await starts()).length).toBeGreaterThan(2);
  expect(await page().evaluate(() => harness.view.state.doc.textContent.split("w399x").length - 1)).toBe(2);
  expect(await drift()).toBeLessThan(0.2);
});
