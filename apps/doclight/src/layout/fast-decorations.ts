/**
 * `DecorationSet.forChild` looks through every child set and every local decoration, and
 * the view calls it once per block: on a long document that is quadratic and costs more
 * than the rest of a keystroke. This gives the same answer with a binary search, and
 * steps aside whenever a decoration spans several blocks.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { DecorationSet, type Decoration } from "@tiptap/pm/view";

interface Internals {
  /** Triples of start, end and set, in order. */
  children: readonly (number | DecorationSet)[];
  local: readonly (Decoration & { inline: boolean })[];
}
type ForChild = (this: DecorationSet, offset: number, node: PmNode) => DecorationSet;

const spansBlocks = new WeakMap<DecorationSet, boolean>();
let original: ForChild | null = null;

export function installFastDecorations(): void {
  const prototype = DecorationSet.prototype as unknown as { forChild?: ForChild };
  if (original || typeof prototype.forChild !== "function") return;
  const slow = prototype.forChild;
  original = slow;
  prototype.forChild = function forChild(offset, node) {
    const { children, local } = this as unknown as Internals;
    if (!Array.isArray(children) || !Array.isArray(local)) return slow.call(this, offset, node);
    if (children.length + local.length < 24) return slow.call(this, offset, node);
    let spans = spansBlocks.get(this);
    if (spans === undefined) {
      spans = local.some((decoration) => decoration.inline);
      spansBlocks.set(this, spans);
    }
    if (spans) return slow.call(this, offset, node);
    if (node.isLeaf) return DecorationSet.empty;
    let low = 0;
    let high = children.length / 3 - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const start = children[middle * 3] as number;
      if (start === offset) return children[middle * 3 + 2] as DecorationSet;
      if (start < offset) low = middle + 1;
      else high = middle - 1;
    }
    return DecorationSet.empty;
  };
}

/** For tests. */
export const slowForChild = (): ForChild | null => original;
