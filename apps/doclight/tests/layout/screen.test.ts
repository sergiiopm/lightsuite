// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { browserSuite } from "./suite";

const { page, session } = browserSuite();

const signature = (target = page()) => target.evaluate(async () => {
  const { doc, parts } = harness.content.report(14);
  await harness.open(doc, parts);
  harness.layout.flush();
  return { starts: harness.starts(), drift: harness.layout.audit().worst };
});

describe("pixel ratios", () => {
  it("breaks pages at the same places at 100, 125, 150, 200 and 300%", async () => {
    const { starts } = await signature();
    expect(starts.length).toBeGreaterThan(12);
    await Promise.all([1.25, 1.5, 2, 3].map(async (deviceScaleFactor) => {
      const other = await session().open({ deviceScaleFactor });
      const result = await signature(other);
      expect({ deviceScaleFactor, starts: result.starts }).toEqual({ deviceScaleFactor, starts });
      expect(result.drift).toBeLessThan(0.4);
      await other.context().close();
    }));
  });
});

describe("late changes", () => {
  it("lays out again when an image arrives", async () => {
    const result = await page().evaluate(async () => {
      const { content } = harness;
      await harness.open(content.doc(...content.lines(40), content.p([{ type: "image", attrs: { mediaId: "late", width: 1905000, height: 1905000 } }]), ...content.lines(20, "After")), content.plainParts());
      const before = harness.starts();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 40;
      harness.media.late = canvas.toDataURL();
      const image = document.querySelector<HTMLImageElement>(".ProseMirror .dl-image-box img");
      const style = document.createElement("style");
      style.textContent = ".dl-image-box{height:500px!important}";
      if (image) {
        document.head.append(style);
        image.src = harness.media.late;
        await new Promise((resolve) => image.addEventListener("load", resolve, { once: true }));
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
      const after = harness.starts();
      const { worst } = harness.layout.audit();
      style.remove();
      return { before, after, worst, found: Boolean(image) };
    });
    expect(result.found).toBe(true);
    expect(result.after).not.toEqual(result.before);
    expect(result.worst).toBeLessThan(0.2);
  });

  it("lays out again when a font arrives", async () => {
    const result = await page().evaluate(async () => {
      const { content } = harness;
      await harness.open(content.doc(...content.lines(60)), content.plainParts());
      const runs = harness.layout.stats.boxesMeasured;
      document.fonts.dispatchEvent(new Event("loadingdone"));
      await harness.layout.whenComplete();
      return { again: harness.layout.stats.boxesMeasured - runs, pages: harness.layout.info.pageCount };
    });
    expect(result).toEqual({ again: 60, pages: 2 });
  });

  it("measures nothing again when only the tracking of changes is switched", async () => {
    expect(await page().evaluate(async () => {
      const { core, editor, layout } = harness;
      const before = { ...layout.stats };
      core.run(editor, core.setTrackChanges(true));
      layout.flush();
      const same = layout.stats.boxesMeasured === before.boxesMeasured;
      core.run(editor, core.setTrackChanges(false));
      return same;
    })).toBe(true);
  });

  it("shows a hidden block before the caret gets there", async () => {
    const result = await page().evaluate(async () => {
      const { doc, parts } = harness.content.report(60);
      await harness.open(doc, parts);
      await new Promise((resolve) => setTimeout(resolve, 60));
      const pos = harness.layout.pageInfo(50)!.from + 2;
      const block = harness.view.dom.children[harness.view.state.doc.resolve(pos).index(0)];
      const before = getComputedStyle(block).visibility;
      harness.caret(pos);
      return [before, getComputedStyle(block).visibility];
    });
    expect(result).toEqual(["hidden", "visible"]);
  });
});

describe("work per key", () => {
  it("measures one block and lays out at most a page or two", async () => {
    const work = await page().evaluate(async () => {
      const { doc, parts } = harness.content.report(60);
      await harness.open(doc, parts);
      const { layout, view } = harness;
      harness.caret(harness.posOf("report analysis") || 200);
      layout.flush();
      const before = { ...layout.stats };
      for (let index = 0; index < 40; index += 1) {
        view.dispatch(view.state.tr.insertText(index % 7 ? "e" : " "));
        await null;
        await null;
      }
      return { boxes: layout.stats.boxesMeasured - before.boxesMeasured, pages: layout.stats.pagesLaid - before.pagesLaid, fast: layout.stats.fast - before.fast };
    });
    expect(work.boxes).toBeLessThanOrEqual(45);
    expect(work.fast).toBeGreaterThan(30);
    expect(work.pages).toBeLessThan(40);
  });
});

const PDFTOTEXT = [process.env.PDFTOTEXT, "C:/Program Files/Git/mingw64/bin/pdftotext.exe", "/usr/bin/pdftotext"].find((file) => file && existsSync(file));

describe("print", () => {
  const print = async (build: string) => {
    const { starts, lines } = await page().evaluate(async (build) => {
      const { content } = harness;
      if (build === "report") {
        const { doc, parts } = content.report(12);
        await harness.open(doc, parts);
      } else {
        const parts = content.plainParts({ endnotes: { e: content.doc(...content.lines(60, "End")) }, footnotes: { f: content.doc(content.p("Foot")) } });
        const base = parts.sections.final;
        parts.sections = { a: { ...base, id: "a" }, final: { ...base, page: { width: 16838, height: 11906, orientation: "landscape" }, columns: { count: 2, space: 720, separator: true } } };
        const rows = Array.from({ length: 70 }, (_, index) => content.row([`Row ${index + 1}`, "x"], index ? {} : { header: true }));
        await harness.open(content.doc(...content.lines(10), content.table(rows, 2), content.p("last", { sectionId: "a" }), ...content.lines(80, "Column"),
          content.p([content.text("notes"), content.footnote("f"), { type: "endnoteRef", attrs: { noteId: "e" } }])), parts);
      }
      const starts = harness.starts();
      // Text of every line on screen, tables apart: there a line of the PDF joins several cells.
      const paragraphs: string[] = [];
      harness.view.state.doc.descendants((node) => {
        if (node.isTextblock) paragraphs.push(node.textBetween(0, node.content.size, "", "\uFFFC"));
        return !node.isTextblock;
      });
      const inTable = new Set<number>();
      let next = 0;
      harness.view.state.doc.descendants((node, _pos, parent) => {
        if (node.isTextblock && (next += 1) && parent?.type.name === "tableCell") inTable.add(next - 1);
      });
      const lines = harness.exportLayout().paragraphs.flatMap(({ i, lines }) =>
        (inTable.has(i) ? [] : lines.map((from, index) => paragraphs[i].slice(from, lines[index + 1]).trim())))
        .filter((line) => line && !line.includes("\uFFFC"));
      void harness.print();
      return { starts, lines };
    }, build);
    await page().waitForFunction(() => document.documentElement.dataset.print === "ready");
    const pdf = await page().pdf({ preferCSSPageSize: true, printBackground: true });
    await page().evaluate(async () => {
      harness.endPrint();
      delete document.documentElement.dataset.print;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const raw = pdf.toString("latin1");
    const sizes = [...raw.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map(([, width, height]) => [Math.round(+width), Math.round(+height)]);
    let texts: string[] | null = null;
    if (PDFTOTEXT) {
      const folder = mkdtempSync(path.join(tmpdir(), "dl-print-"));
      try {
        writeFileSync(path.join(folder, "a.pdf"), pdf);
        texts = execFileSync(PDFTOTEXT, ["-enc", "UTF-8", "-raw", path.join(folder, "a.pdf"), "-"]).toString().split("\f").slice(0, -1);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    return { starts, lines, sizes, texts, pictures: /\/Subtype\s*\/Image/.test(raw), fonts: /\/FontFile/.test(raw) };
  };
  const flat = (value: string) => value.replace(/[\s|]+/g, "");

  it("gives a PDF with the pages of the screen, as text", async () => {
    const { starts, lines, sizes, texts, pictures, fonts } = await print("report");
    expect(sizes).toHaveLength(starts.length);
    expect(sizes[0]).toEqual([595, 842]);
    expect([pictures, fonts]).toEqual([false, true]);
    texts?.forEach((text, index) => {
      expect(flat(text)).toContain(flat(starts[index].split("|")[0].slice(0, 20)));
      expect(flat(text)).toContain(`Page${index + 1}of${starts.length}`);
    });
    if (!texts) return;
    // The same words in every line.
    const printed = new Set(texts.flatMap((text) => text.split(/\r?\n/).map(flat)));
    expect(lines.length).toBeGreaterThan(400);
    expect(lines.filter((line) => !printed.has(flat(line)))).toEqual([]);
  });

  it("prints mixed paper, repeated headers, columns and notes", async () => {
    const { sizes, texts, starts } = await print("mixed");
    expect(sizes).toHaveLength(starts.length);
    expect([sizes[0], sizes.at(-1)]).toEqual([[595, 842], [842, 595]]);
    if (!texts) return;
    const all = texts.map(flat);
    expect(all[1]).toContain("Row1x");
    for (const word of ["Row69x", "Column80", "Foot", "End1End2", "End60"]) expect(all.filter((text) => text.includes(word)), word).toHaveLength(1);
  });
});
