/**
 * Decorations kept per top-level block. ProseMirror's own sets store positions, so every
 * keystroke remaps all of them and then searches the whole set once per block, which is
 * quadratic. Here each block owns its decorations, relative to itself: nothing moves when
 * the text before it changes, and unchanged blocks compare equal by identity.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface DrawnBlock {
  /** On the block itself. Its position is ignored. */
  outer: Decoration | null;
  /** On its content, with positions relative to it. */
  inner: DecorationSet;
}

interface Movable extends Decoration {
  copy(from: number, to: number): Decoration;
}
const NONE: Decoration[] = [];

export class BlockDecorations extends DecorationSet {
  private starts: number[] | null = null;
  private outer: Decoration[] | null = null;
  private cursor = 0;

  constructor(private readonly doc: PmNode, private readonly blockAt: (index: number) => DrawnBlock | null) {
    // Its own local and child decorations, which the types leave out.
    super(...([NONE, NONE] as unknown as []));
  }

  private offsets(): number[] {
    if (!this.starts) {
      this.starts = [];
      let pos = 0;
      for (let index = 0; index < this.doc.childCount; index += 1) {
        this.starts.push(pos);
        pos += this.doc.child(index).nodeSize;
      }
    }
    return this.starts;
  }

  /** Last block that starts at or before `pos`. */
  private indexAt(pos: number): number {
    const starts = this.offsets();
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= pos) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  forChild(offset: number, node: PmNode): DecorationSet {
    if (node.isLeaf) return DecorationSet.empty;
    // The view asks block after block.
    if (this.offsets()[this.cursor] !== offset) this.cursor = this.indexAt(offset);
    const block = this.blockAt(this.cursor);
    this.cursor += 1;
    return block?.inner ?? DecorationSet.empty;
  }

  locals(): Decoration[] {
    if (!this.outer) {
      this.outer = [];
      const starts = this.offsets();
      for (let index = 0; index < starts.length; index += 1) {
        const deco = this.blockAt(index)?.outer as Movable | null | undefined;
        if (deco) this.outer.push(deco.copy(starts[index], starts[index] + this.doc.child(index).nodeSize));
      }
    }
    return this.outer;
  }
  localsInner(): Decoration[] {
    return this.locals();
  }

  eq(other: unknown): boolean {
    return this === other;
  }

  override find(start = 0, end = this.doc.content.size, predicate?: (spec: unknown) => boolean): Decoration[] {
    const found: Decoration[] = [];
    const starts = this.offsets();
    for (let index = this.indexAt(Math.max(0, start - 1)); index < starts.length && starts[index] <= end; index += 1) {
      const block = this.blockAt(index);
      if (!block) continue;
      const from = starts[index];
      const to = from + this.doc.child(index).nodeSize;
      if (block.outer && to >= start && (!predicate || predicate(block.outer.spec))) {
        found.push((block.outer as Movable).copy(from, to));
      }
      for (const deco of block.inner.find(start - from - 1, end - from - 1, predicate)) {
        found.push((deco as Movable).copy(deco.from + from + 1, deco.to + from + 1));
      }
    }
    return found;
  }

  /** The plugins build a new set for each document, so this only serves code that treats all sets alike. */
  override map(...[mapping, doc, options]: Parameters<DecorationSet["map"]>): DecorationSet {
    return DecorationSet.create(this.doc, this.find()).map(mapping, doc, options);
  }
  override add(...[doc, decorations]: Parameters<DecorationSet["add"]>): DecorationSet {
    return DecorationSet.create(doc, [...this.find(), ...decorations]);
  }
  override remove(decorations: Decoration[]): DecorationSet {
    return DecorationSet.create(this.doc, this.find()).remove(decorations);
  }
}
