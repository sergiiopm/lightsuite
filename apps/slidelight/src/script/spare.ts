/**
 * The open slide always has a line below its title, though nothing is written in it yet: without one, a click
 * there went to the notes. It comes and goes with the caret, and the engine never hears of it, see `written`.
 */
import { Plugin } from "prosemirror-state";
import { isWide, slideAt } from "./commands";
import { isItem, newLineId, schema, spareIn } from "./schema";

/** Set on changes that come from the engine, which already has them. */
export const FROM_ENGINE = "engine";
/** Set on the changes that only put that line or take it away. Nobody wrote them. */
export const SPARE = "spare";

/** `held`: nothing may move yet, see `hold` in `editor.ts`. */
export const spareLine = (held: () => boolean = () => false): Plugin => new Plugin({
  appendTransaction(transactions, _old, state) {
    // After a text of the engine comes the caret, and only then is it known which slide is open.
    if (held() || isWide(state) || transactions.some((transaction) => transaction.docChanged && transaction.getMeta(FROM_ENGINE))) return null;
    const { tr } = state;
    const open = slideAt(state.selection.$head).index;
    state.doc.forEach((node, pos, index) => {
      const at = tr.mapping.map(pos) + 1 + node.firstChild!.nodeSize;
      const spare = spareIn(node);
      if (index !== open && spare) tr.delete(at, at + spare.nodeSize);
      if (index === open && !node.children.some(isItem)) tr.insert(at, schema.nodes.line.create({ id: newLineId() }));
    });
    return tr.docChanged ? tr.setMeta(SPARE, true) : null;
  },
});
