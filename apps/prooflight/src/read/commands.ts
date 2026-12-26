import { createStore } from "@/app/store";
import type { Paper } from "~/app/paper";
import { close } from "~/find/finder";
import { registerCommands } from "~/shell/commands";
import { Table } from "~/table/table";
import { choose } from "~/table/sheets";
import { lettersOf, MOST_ZOOM, Reader } from "./reader";

const STEP = 1.15;
const zoom = (by: number) => (paper: Paper) => {
  if (paper.stage instanceof Reader) paper.stage.zoomTo(by ? paper.zoom * by : 1);
  else if (paper.stage instanceof Table && by) paper.stage.resize(by);
};
const page = (index: (paper: Paper) => number) => (paper: Paper) => paper.stage?.goTo(Math.max(0, Math.min(paper.sheets.length - 1, index(paper))));
/** Grows each time that the box for the page number is asked for. */
export const asked = createStore(0);

/** From the first letter to the last one of the whole document. */
async function selectAll(paper: Paper): Promise<void> {
  if (paper.far) return choose(paper, paper.sheets.map(({ id }) => id));
  const last = paper.sheets.at(-1)!;
  const facts = await paper.read(last);
  paper.range = { from: { sheet: paper.sheets[0].id, at: 0 }, to: { sheet: last.id, at: lettersOf(facts).chars.length } };
  paper.pulse();
}
/** One thing at a time, from the last one that was done to the first. */
export const leaves: { is(paper: Paper): boolean; leave(paper: Paper): void }[] = [
  { is: ({ range }) => range !== null, leave: (paper) => { paper.range = null; paper.pulse(); } },
  { is: ({ find }) => find !== null, leave: close },
];
registerCommands([
  { id: "view.leave", label: "find.close", hidden: true, shortcut: "Escape", notInText: true, enabled: (paper) => leaves.some(({ is }) => is(paper)), run: (paper) => leaves.find(({ is }) => is(paper))!.leave(paper) },
  { id: "text.copy", label: "read.copy", words: "words.copy", icon: "copy", shortcut: "Mod+C", quietKey: true, enabled: ({ range, may }) => range !== null && may.copy, why: "why.text", run: () => void document.execCommand("copy") },
  { id: "text.all", label: "read.all", words: "words.all", shortcut: "Mod+A", notInText: true, run: (paper) => void selectAll(paper) },
  { id: "view.zoomIn", label: "read.zoomIn", words: "words.zoom", shortcut: "Mod++", alias: "Mod+=", enabled: ({ zoom: now, far }) => far || now < MOST_ZOOM, run: zoom(STEP) },
  { id: "view.zoomOut", label: "read.zoomOut", words: "words.zoom", shortcut: "Mod+-", run: zoom(1 / STEP) },
  { id: "view.zoomFit", label: "read.zoomFit", words: "words.zoom", shortcut: "Mod+0", enabled: ({ zoom: now, far }) => !far && now !== 1, run: zoom(0) },
  { id: "page.go", label: "read.goLong", words: "words.goTo", shortcut: "Mod+G", run: () => asked.set((count) => count + 1) },
  { id: "page.next", label: "read.next", enabled: ({ now, sheets }) => now < sheets.length - 1, run: page(({ now }) => now + 1) },
  { id: "page.previous", label: "read.previous", enabled: ({ now }) => now > 0, run: page(({ now }) => now - 1) },
  { id: "page.first", label: "read.first", shortcut: "Mod+Home", notInText: true, run: page(() => 0) },
  { id: "page.last", label: "read.last", shortcut: "Mod+End", notInText: true, run: page(({ sheets }) => sheets.length - 1) },
]);
