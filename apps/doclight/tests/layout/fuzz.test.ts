// @vitest-environment node
/** Random edits: the pages must be the ones a layout from scratch gives, and the text where they say. */
import { describe, expect, it } from "vitest";
import { browserSuite } from "./suite";

const { page } = browserSuite();

const edit = (seed: number) => page().evaluate(async (seed) => {
  const { content } = harness;
  const rnd = content.random(seed);
  const base = content.report(14);
  const parts = content.plainParts({ footnotes: base.parts.footnotes, stories: base.parts.stories });
  parts.sections.final = { ...base.parts.sections.final };
  parts.sections.s1 = { ...base.parts.sections.final, id: "s1" };
  if (seed % 2) {
    parts.sections.s1.columns = { count: 2, space: 708, separator: false };
    parts.sections.final.type = "continuous";
  }
  const blocks = base.doc.content!;
  const end = blocks.findIndex((block, index) => index >= 80 && block.type === "paragraph");
  blocks[end] = { ...blocks[end], attrs: { ...blocks[end].attrs, sectionId: "s1" } };
  blocks.splice(30, 0,
    content.p([content.text("x ".repeat(200)), { type: "pageBreak" }, content.text("y ".repeat(300))]),
    content.table(Array.from({ length: 12 }, (_, index) => content.row([
      content.cell(content.lines(1 + Math.floor(rnd() * 14))),
      content.cell([content.p("word ".repeat(Math.floor(rnd() * 150)))]),
    ], { cantSplit: rnd() < 0.2, header: index === 0 })), 2));
  await harness.open(base.doc, parts);
  const { layout } = harness;
  const bad: unknown[] = [];
  let worst = 0;
  for (let step = 0; step < 45 && bad.length < 3; step += 1) {
    const { doc, tr } = harness.view.state;
    const index = Math.floor(rnd() * doc.childCount);
    let pos = 0;
    for (let before = 0; before < index; before += 1) pos += doc.child(before).nodeSize;
    const node = doc.child(index);
    const kind = rnd();
    let name = "";
    if (node.isTextblock && kind < 0.35) {
      name = "type";
      tr.insertText("some more text to insert ".repeat(1 + Math.floor(rnd() * 8)), pos + 1);
    } else if (node.isTextblock && kind < 0.5 && node.content.size > 4) {
      name = "split";
      tr.split(pos + 1 + Math.floor(rnd() * node.content.size));
    } else if (kind < 0.7 && index < doc.childCount - 3) {
      name = "delete";
      tr.delete(pos, pos + node.nodeSize + (rnd() < 0.5 ? doc.child(index + 1).nodeSize : 0));
    } else if (kind < 0.8) {
      name = "undo";
      harness.undo();
    } else if (node.type.name === "table") {
      name = "cell";
      let at = -1;
      node.descendants((child, rel) => {
        if (child.isText && at < 0 && rnd() < 0.2) at = pos + 1 + rel;
      });
      if (at > 0) tr.insertText("cell text ".repeat(1 + Math.floor(rnd() * 20)), at);
    } else if (node.isTextblock) {
      name = "attributes";
      tr.setNodeMarkup(pos, null, {
        ...node.attrs, keepNext: rnd() < 0.5, spaceBefore: rnd() < 0.5 ? 240 : null, pageBreakBefore: rnd() < 0.15,
      });
    }
    if (name !== "undo") harness.view.dispatch(tr);
    layout.flush();
    const drift = layout.audit().worst;
    const quick = layout.signature();
    layout.invalidate();
    layout.flush();
    const full = layout.signature();
    worst = Math.max(worst, drift, layout.audit().worst);
    const at = full.findIndex((value, number) => value !== quick[number]);
    if (at >= 0 || full.length !== quick.length) bad.push({ step, name, index, page: at + 1, quick: quick[at], full: full[at] });
  }
  return { bad, worst };
}, seed);

/** Typing in cells of a table over several pages, where most keys change no height. */
const typeInCells = (seed: number, zoom: number) => page().evaluate(async ({ seed, zoom }) => {
  const { content, view: _view } = harness;
  const rnd = content.random(seed);
  const rows = Array.from({ length: 70 }, (_, index) => content.row([
    `Row ${index}`,
    content.cell([content.p(content.words(3 + Math.floor(rnd() * 90), rnd)), content.p("Second")]),
    content.cell([content.table([content.row(["Inner", content.words(4, rnd)])], 2, { grid: [1300, 1300] }), content.p("")]),
  ], { header: index === 0 }));
  await harness.open(content.doc(...content.lines(12), content.table(rows, 3), ...content.lines(60)), content.plainParts(), { zoom });
  const { layout } = harness;
  const bad: unknown[] = [];
  const spots: number[] = [];
  harness.view.state.doc.descendants((node, pos) => {
    if (node.isTextblock && pos > 200) spots.push(pos + 1 + Math.floor(node.content.size / 2));
  });
  const fast = layout.stats.fast;
  for (let round = 0; round < 12 && bad.length < 3; round += 1) {
    let at = Math.floor(rnd() * harness.view.state.doc.content.size * 0.8);
    at = harness.view.state.doc.resolve(at).parent.isTextblock ? at : spots[Math.floor(rnd() * spots.length * 0.5)];
    if (!harness.view.state.doc.resolve(at).parent.isTextblock) continue;
    harness.caret(at);
    const count = 6 + Math.floor(rnd() * 30);
    for (let key = 0; key < count; key += 1) {
      harness.view.dispatch(harness.view.state.tr.insertText(key % 5 ? "e" : " "));
      await null;
      await null;
    }
    const drift = layout.audit().worst;
    const quick = layout.signature();
    layout.invalidate();
    layout.flush();
    const full = layout.signature();
    const page = full.findIndex((value, number) => value !== quick[number]);
    if (page >= 0 || full.length !== quick.length || drift > 0.6) bad.push({ round, drift, quick: quick[page], full: full[page] });
  }
  return { bad, fast: layout.stats.fast - fast };
}, { seed, zoom });

describe("incremental layout equals a full one", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("after random edits, seed %i", async (seed) => {
    const { bad, worst } = await edit(seed);
    expect(bad).toEqual([]);
    expect(worst).toBeLessThan(0.6);
  });

  it.each([[1, 1], [2, 1], [3, 1.25], [4, 0.8]])("while typing in cells, seed %i, zoom %f", async (seed, zoom) => {
    const { bad, fast } = await typeInCells(seed, zoom);
    expect(bad).toEqual([]);
    expect(fast).toBeGreaterThan(20);
  });
});
