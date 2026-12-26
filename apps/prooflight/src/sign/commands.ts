import { heldOf, moved, sized } from "~/mark/marks";
import type { Paper } from "~/app/paper";
import { leaves } from "~/read/commands";
import { registerCommands } from "~/shell/commands";
import { begin, done, end, forget, last, less, ready, signing } from "./sign";

const isInk = (paper: Paper) => heldOf(paper)?.kind === "ink";
const size = (by: number) => (paper: Paper) => void paper.edit({ do: "note", note: sized(heldOf(paper)!, by) }, true);
/** By points of the page, whatever its turn. */
const nudge = (dx: number, dy: number) => (paper: Paper) => {
  const turn = (((paper.facts(paper.sheets[paper.indexOf(heldOf(paper)!.sheet)])?.turn ?? 0) + paper.sheets[paper.indexOf(heldOf(paper)!.sheet)].turn) % 360 + 360) % 360;
  const [x, y] = turn === 90 ? [-dy, dx] : turn === 180 ? [-dx, -dy] : turn === 270 ? [dy, -dx] : [dx, dy];
  void paper.edit({ do: "note", note: moved(heldOf(paper)!, x, y) }, true);
};
const loose = (paper: Paper) => ["ink", "comment"].includes(heldOf(paper)?.kind ?? "") && paper.mode === "read" && !paper.far;
registerCommands([
  { id: "sign", label: "sign.long", words: "sign.words", icon: "sign", enabled: ({ mode, may, far }) => mode === "read" && may.note && !far, why: "why.note", run: begin },
  { id: "sign.done", label: "sign.done", hidden: true, shortcut: "Enter", notInText: true, enabled: ({ mode }) => mode === "sign" && ready(), run: () => void done() },
  { id: "sign.forget", label: "sign.forget", words: "sign.words", enabled: () => last.get() !== null, why: "why.sign", run: forget },
  { id: "ink.more", label: "sign.more", icon: "plus", hidden: true, enabled: isInk, run: size(1.1) },
  { id: "ink.less", label: "sign.less", icon: "minus", hidden: true, enabled: isInk, run: size(1 / 1.1) },
  ...([["ArrowLeft", -1, 0], ["ArrowRight", 1, 0], ["ArrowUp", 0, 1], ["ArrowDown", 0, -1]] as const).map(([key, dx, dy]) => (
    { id: `note.${key}`, label: "sign.nudge" as const, hidden: true, shortcut: key, notInText: true, enabled: loose, run: nudge(dx * 2, dy * 2) })),
]);
leaves.unshift({ is: ({ mode }) => mode === "sign", leave: (paper) => { if (signing.get()?.strokes.length) less(); else end(paper); } });
