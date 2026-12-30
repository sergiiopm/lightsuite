// @vitest-environment node
/** What the pixels show of tables with a style and of the text of shapes, and what the pages leave out. */
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { undrawnIn } from "@/app/undrawn";
import type { NodeJson } from "@/model/document";
import { cli, corpusFiles } from "./corpus";
import { browserSuite } from "./suite";

const { page, session } = browserSuite({ deviceScaleFactor: 2 });

/** The darkest pixel, 0 to 255, of a rectangle of the window. */
const darkest = async (at: { x: number; y: number; width: number; height: number }) => {
  const shot = (await page().screenshot({ clip: at })).toString("base64");
  return page().evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const pen = canvas.getContext("2d")!;
    pen.drawImage(image, 0, 0);
    const { data: bytes } = pen.getImageData(0, 0, image.width, image.height);
    let least = 255;
    for (let index = 0; index < bytes.length; index += 4) least = Math.min(least, bytes[index]);
    return least;
  }, shot);
};

/** Programs that show a PDF fill every pixel that a rectangle touches: what is painted later takes some of its neighbors. */
const EDGE = 1;

/**
 * How light each point of the first page of a PDF with a cell of the darkest shading ends up, from 0 to 1, in pixels of the page. Reads only the
 * rectangles, which is all that tables are made of.
 */
function painted(pdf: Buffer): (x: number, y: number) => number {
  let page = "";
  for (let from = pdf.indexOf("stream\n"); from >= 0 && !page; from = pdf.indexOf("stream\n", from + 1)) {
    try {
      const text = inflateSync(pdf.subarray(from + 7)).toString("latin1");
      if (/^\.502 .* rg$/m.test(text)) page = text;
    } catch {
      // Not compressed text.
    }
  }
  type Box = [number, number, number, number];
  interface State { scale: number; clip: Box; light: number }
  const fills: { box: Box; light: number }[] = [];
  const saved: State[] = [];
  let state: State = { scale: 1, clip: [0, 0, 1e9, 1e9], light: 0 };
  let boxes: Box[] = [];
  const within = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  let first = true;
  for (const line of page.split("\n")) {
    const words = line.trim().split(/\s+/);
    const numbers = words.map(Number);
    const act = words[words.length - 1];
    if (act === "q") saved.push({ ...state });
    else if (act === "Q") state = saved.pop() ?? state;
    // The first one turns points into units of the page, which are the ones wanted here.
    else if (act === "cm") {
      if (!first) state.scale *= numbers[0];
      first = false;
    } else if (/(^| )rg$/.test(line.trim())) state.light = numbers[words.length - 4];
    else if (act === "re") boxes.push([numbers[0], numbers[1], numbers[0] + numbers[2], numbers[1] + numbers[3]].map((value) => value * state.scale) as Box);
    else if (words[0].startsWith("W")) {
      for (const box of boxes) state.clip = within(state.clip, box);
      boxes = [];
    } else if (act === "f") {
      for (const box of boxes) fills.push({ box: within(state.clip, box).map((value, side) => value + (side < 2 ? -EDGE : EDGE)) as Box, light: state.light });
      boxes = [];
    }
  }
  // 300 units in an inch against 96 pixels.
  return (x, y) => fills.findLast(({ box }) => x * 3.125 >= box[0] && x * 3.125 < box[2] && y * 3.125 >= box[1] && y * 3.125 < box[3])?.light ?? 1;
}

/** Like Word's Medium Grid 2: lines everywhere but in the first column and in the last row, whose top line is thick. */
const grid = () => page().evaluate(async () => {
  const { content } = harness;
  const line = (size: number) => ({ style: "single", size, color: "000000" });
  const nil = { style: "nil", size: 0, color: "000000" };
  const none = { top: nil, left: nil, bottom: nil, right: nil, insideH: nil, insideV: nil };
  const parts = content.plainParts();
  parts.styles.styles.Grid = {
    id: "Grid", name: "Grid", type: "table", table: {
      borders: { top: line(8), left: line(8), bottom: line(8), right: line(8), insideH: line(8), insideV: line(8) },
      shading: "C0C0C0",
      regions: {
        lastRow: { shading: "FFFFFF", borders: { ...none, top: line(12) } }, firstCol: { shading: "FFFFFF", borders: none }, band1Horz: { shading: "808080" },
      },
    },
  } as never;
  const row = () => content.row(["", "", ""]);
  await harness.open(content.doc(content.p("Before"), content.table([row(), row(), row(), row()], 3, {
    styleId: "Grid", look: ["lastRow", "firstCol", "band1Horz"],
  }), content.p("After")), parts);
  return [...document.querySelectorAll(".ProseMirror tr")].map((item) => [...item.children].map((cell) => {
    const { left, top, right, bottom } = cell.getBoundingClientRect();
    return { left, top, right, bottom, classes: cell.className };
  }));
});

describe("tables with a style", () => {
  it.skipIf(!cli)("prints the lines over the shading of the cells", async () => {
    await page().emulateMedia({ media: "print" });
    const { body, parts } = corpusFiles(["51"])[0].read();
    const rows = await page().evaluate(async ([body, parts]) => {
      await harness.open(body as never, parts as never);
      void harness.print();
      while (document.documentElement.dataset.print !== "ready") await new Promise((resolve) => setTimeout(resolve, 5));
      const table = [...document.querySelectorAll("body > :last-child .tr-lastRow")].at(-1)!.closest("table")!;
      let sheet: Element = table;
      while (sheet.parentElement!.parentElement !== document.body) sheet = sheet.parentElement!;
      const from = sheet.getBoundingClientRect();
      return [...table.querySelectorAll("tr")].map((row) => [...row.children].map((cell) => {
        const { left, top, right, bottom } = cell.getBoundingClientRect();
        return { left: left - from.left, right: right - from.left, top: top - from.top, bottom: bottom - from.top };
      }));
    }, [body, parts] as const);
    const pdf = await page().pdf({ preferCSSPageSize: true, printBackground: true });
    await page().evaluate(() => {
      harness.endPrint();
      delete document.documentElement.dataset.print;
    });
    await page().emulateMedia({ media: null });
    const at = painted(pdf);
    /** How much of the line is seen, in pixels. */
    const black = (light: (step: number) => number) => Array.from({ length: 80 }, (_, index) => light((index - 40) / 20)).filter((value) => value === 0).length / 20;
    for (const row of rows.slice(0, -1)) {
      const [, days, amount] = row;
      expect(at(days.left + 20, days.top + 4)).toBeGreaterThan(0.4);
      expect(black((step) => at(days.right + step, days.top + 9))).toBeGreaterThan(0.94);
      expect(black((step) => at(amount.left + 20, amount.top + step))).toBeGreaterThan(0.94);
    }
  });
  it("takes the line of the total to the first column, which has none", async () => {
    const rows = await grid();
    const total = rows[3];
    expect(await darkest({ x: total[0].left + 20, y: total[0].top - 3, width: 8, height: 6 })).toBeLessThan(30);
    expect(await darkest({ x: total[1].left + 20, y: total[1].top - 3, width: 8, height: 6 })).toBeLessThan(30);
    expect(await darkest({ x: rows[1][0].left + 20, y: rows[1][0].top - 3, width: 8, height: 6 })).toBe(255);
  });
  it("does not show the shading of the style around cells with another one", async () => {
    const [first] = await grid();
    expect(await darkest({ x: first[0].left - 3, y: first[0].top - 3, width: 40, height: 20 })).toBe(255);
  });
});

it.skipIf(!cli)("prints no empty page after a picture whose paragraph started on the page before", async () => {
  const { body, parts, pages } = { ...corpusFiles(["18"])[0].read(), pages: corpusFiles(["18"])[0].reference.pages };
  await page().evaluate(async ([body, parts]) => {
    await harness.open(body as never, parts as never);
    void harness.print();
    while (document.documentElement.dataset.print !== "ready") await new Promise((resolve) => setTimeout(resolve, 5));
  }, [body, parts] as const);
  const pdf = (await page().pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
  await page().evaluate(() => {
    harness.endPrint();
    delete document.documentElement.dataset.print;
  });
  expect(pdf.match(/\/MediaBox ?\[/g)).toHaveLength(pages);
});

it("puts the text of a shape in its color and its place", async () => {
  const shape = (more: object) => page().evaluate(async (more) => {
    const { content } = harness;
    await harness.open(content.doc(content.p([{
      type: "shape", attrs: { geometry: "rect", width: 1905000, height: 1905000, fill: "2E7D32", textDoc: content.doc(content.p("Text")) as never, ...more },
    }])), content.plainParts());
    const box = document.querySelector(".ProseMirror .dl-textbox")!;
    const text = box.querySelector("p")!;
    const outer = box.getBoundingClientRect();
    const inner = text.getBoundingClientRect();
    return { color: getComputedStyle(text).color, above: Math.round(inner.top - outer.top), below: Math.round(outer.bottom - inner.bottom) };
  }, more);
  const plain = await shape({});
  expect(plain.color).toBe("rgb(0, 0, 0)");
  expect(plain.above).toBeLessThan(10);
  const middle = await shape({ textColor: "FFFFFF", textAnchor: "middle" });
  expect(middle.color).toBe("rgb(255, 255, 255)");
  expect(Math.abs(middle.above - middle.below)).toBeLessThan(2);
  expect((await shape({ textAnchor: "bottom" })).below).toBeLessThan(10);
  expect(session().errors).toEqual([]);
});

it("prints nothing of what marks the selection", async () => {
  /** The pages, in pixels. */
  const paper = async () => {
    await page().evaluate(async () => {
      void harness.print();
      while (document.documentElement.dataset.print !== "ready") await new Promise((resolve) => setTimeout(resolve, 5));
    });
    await page().emulateMedia({ media: "print" });
    const shot = await page().screenshot();
    await page().emulateMedia({ media: null });
    await page().evaluate(() => {
      harness.endPrint();
      delete document.documentElement.dataset.print;
    });
    return shot;
  };
  await page().evaluate(async () => {
    const { content } = harness;
    harness.media = { one: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4'><rect width='4' height='4' fill='teal'/></svg>" };
    await harness.open(content.doc(
      content.p([{ type: "image", attrs: { mediaId: "one", width: 1905000, height: 952500 } }]),
      content.p([{ type: "shape", attrs: { geometry: "rect", width: 1905000, height: 952500, fill: "2E7D32", textDoc: content.doc(content.p("Text")) as never } }]),
      { type: "rawBlock", attrs: { xml: '<w:altChunk r:id="rId9"/>', label: "altChunk", text: "", links: null } },
      content.table([content.row(["One", "Two"]), content.row(["Three", "Four"])], 2),
      content.p("After"),
    ), content.plainParts());
  });
  const clean = await paper();
  const text = page().locator(".dl-stage > .ProseMirror, #mount .ProseMirror").first();
  const cell = async (index: number) => (await text.locator("td").nth(index).boundingBox())!;
  const marks: Record<string, () => Promise<unknown>> = {
    ".dl-image-box > .dl-resize": () => text.locator(".dl-image-box").click(),
    ".dl-textbox-editor": () => text.locator(".dl-textbox").click(),
    ".ProseMirror-selectednode": () => text.locator(".dl-raw-block").click(),
    ".selectedCell": async () => {
      const [from, to] = [await cell(0), await cell(3)];
      await page().mouse.move(from.x + 20, from.y + 5);
      await page().mouse.down();
      await page().mouse.move(to.x + 20, to.y + 5, { steps: 5 });
      await page().mouse.up();
    },
    ".column-resize-handle": async () => {
      const { x, width, y } = await cell(0);
      await page().mouse.move(x + width, y + 5, { steps: 2 });
    },
  };
  for (const [mark, select] of Object.entries(marks)) {
    await select();
    await text.locator(mark).first().waitFor({ state: "attached", timeout: 5000 });
    expect((await paper()).equals(clean), mark).toBe(true);
  }
});

describe.skipIf(!cli)("what the pages leave out", () => {
  it("is known in each file of the corpus", () => {
    const found = Object.fromEntries(corpusFiles().map((file) => {
      const { body, parts } = file.read();
      return [file.name.slice(0, 2), Object.fromEntries(undrawnIn(body as NodeJson & { type: string }, parts))];
    }).filter(([, kinds]) => Object.keys(kinds).length));
    expect(found).toEqual({
      35: { group: 1, wordArt: 1, shape: 4 }, 36: { smartArt: 2 }, 37: { chart: 2 }, 38: { ole: 1 }, 41: { wordArt: 1 }, 47: { pageBorder: 1 }, 51: { chart: 1 },
    });
  }, 60_000);
});
