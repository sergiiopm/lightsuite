/** What is done to the shapes of a slide, for the bar, the keys and the palette. */
import type { MessageKey } from "@/app/i18n";
import { fromKeyboard } from "@/ui/input-mode";
import type { Deck, Drawing } from "~/app/deck";
import type { Edit, Shift, Stack } from "~/app/model";
import { removePicture } from "~/looks/pictures";
import { registerCommands, type AppCommand } from "~/shell/commands";
import { EMU, aligned, distributed, type Alignment } from "./places";

const change = (deck: Deck, edit: Edit) => {
  // A text that is being written is over: this is about the shape.
  if (deck.canvas?.writer) deck.draft?.close();
  void deck.edit(edit);
  deck.canvas?.focus();
};
const arrange = (deck: Deck, shapes: Shift[]) => {
  if (shapes.length) change(deck, { type: "arrange", slide: deck.current, shapes });
};
const some = ({ taken }: Deck) => taken.length > 0;
const insert = (drawing: Drawing, label: MessageKey): AppCommand => ({
  id: `insert.${drawing}`, label, of: "stage.insertOf", words: "words.insert", enabled: ({ canvas }) => canvas !== null,
  // With the pointer it is drawn where one wants. With the keys it goes to the middle.
  run: (deck) => {
    if (fromKeyboard()) return void deck.canvas?.insert(drawing);
    deck.draws(deck.drawing === drawing ? null : drawing);
    requestAnimationFrame(() => deck.canvas?.focus());
  },
});
const align = (how: Alignment, label: MessageKey): AppCommand => ({
  id: `shape.${how}`, label, words: "words.align", enabled: some,
  run: (deck) => {
    const [w, h] = deck.size;
    arrange(deck, aligned(deck.taken, how, [0, 0, w * EMU, h * EMU]));
  },
});
const stack = (to: Stack, label: MessageKey, shortcut: string): AppCommand => ({
  id: `shape.${to}`, label, words: "words.order", shortcut, enabled: some, run: (deck) => change(deck, { type: "stack", slide: deck.current, shapes: [...deck.chosen], to }),
});
const spread = (axis: 0 | 1, label: MessageKey): AppCommand => ({
  id: axis ? "shape.spreadDown" : "shape.spreadAcross", label, words: "words.align", enabled: ({ taken }) => taken.length > 2, run: (deck) => arrange(deck, distributed(deck.taken, axis)),
});

export const INSERTS = ["text", "rect", "roundRect", "ellipse", "triangle", "rightArrow", "line", "arrow"].map((drawing) => `insert.${drawing}`);
export const ALIGNMENTS = [["left", "centre", "right"], ["top", "middle", "bottom"], ["spreadAcross", "spreadDown"]].map((group) => group.map((how) => `shape.${how}`));
export const ORDERS = [["front", "forward", "backward", "back"], ["group", "ungroup"]].map((group) => group.map((how) => `shape.${how}`));

registerCommands([
  insert("text", "stage.textBox"), insert("rect", "stage.rect"), insert("roundRect", "stage.roundRect"), insert("ellipse", "stage.ellipse"),
  insert("triangle", "stage.triangle"), insert("rightArrow", "stage.rightArrow"), insert("line", "stage.line"), insert("arrow", "stage.arrow"),
  align("left", "stage.alignLeft"), align("centre", "stage.alignCentre"), align("right", "stage.alignRight"),
  align("top", "stage.alignTop"), align("middle", "stage.alignMiddle"), align("bottom", "stage.alignBottom"),
  spread(0, "stage.spreadAcross"), spread(1, "stage.spreadDown"),
  stack("front", "stage.front", "Mod+Shift+PageUp"), stack("forward", "stage.forward", "Mod+PageUp"),
  stack("backward", "stage.backward", "Mod+PageDown"), stack("back", "stage.back", "Mod+Shift+PageDown"),
  { id: "shape.group", label: "stage.group", shortcut: "Mod+G", enabled: ({ taken }) => taken.length > 1 && taken.every(({ groups }) => groups), run: (deck) => change(deck, { type: "group", slide: deck.current, shapes: [...deck.chosen] }) },
  { id: "shape.ungroup", label: "stage.ungroup", shortcut: "Mod+Shift+G", enabled: ({ taken }) => taken.some(({ kind }) => kind === "grpSp"), run: (deck) => change(deck, { type: "ungroup", slide: deck.current, shapes: deck.taken.filter(({ kind }) => kind === "grpSp").map(({ id, nth }) => ({ id, nth })) }) },
  {
    id: "shape.copy", label: "stage.copy", words: "words.copy", shortcut: "Mod+D", enabled: ({ taken }) => taken.length > 0 && taken.every(({ copies }) => copies),
    // In the script and the list of slides the same key is for the slide.
    heard: () => document.activeElement?.classList.contains("live") ?? false,
    run: (deck) => change(deck, { type: "copy", slide: deck.current, shapes: [...deck.chosen], dx: 20 * EMU, dy: 20 * EMU }),
  },
  { id: "shape.delete", label: "stage.remove", words: "words.remove", icon: "trash", enabled: some, run: (deck) => void (removePicture(deck) || change(deck, { type: "remove", slide: deck.current, shapes: [...deck.chosen] })) },
]);
