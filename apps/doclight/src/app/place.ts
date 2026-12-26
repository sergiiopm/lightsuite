/** The same place of a text in another version of its document. */
import type { Node as PmNode } from "@tiptap/pm/model";

interface Block {
  /** Where its content starts. */
  start: number;
  /** One character for each position, so that an offset in one is an offset in the other. */
  text: string;
}

function textOf(block: PmNode): string {
  let text = "";
  block.forEach((node) => {
    text += node.isText ? node.text! : node.isLeaf ? "\uFFFC".repeat(node.nodeSize) : `\uFFFB${textOf(node)}\uFFFB`;
  });
  return text;
}

function blocksOf(doc: PmNode): Block[] {
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) blocks.push({ start: pos + 1, text: textOf(node) });
    return !node.isTextblock;
  });
  return blocks;
}

/** How many are the same at the start of both, and then at their end. */
function shared<T>(before: ArrayLike<T>, after: ArrayLike<T>, same: (a: T, b: T) => boolean = (a, b) => a === b): [number, number] {
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && same(before[start], after[start])) start += 1;
  let end = 0;
  while (end < limit - start && same(before[before.length - 1 - end], after[after.length - 1 - end])) end += 1;
  return [start, end];
}

/**
 * The paragraph is looked for among those that changed: the same one, or else the most similar, and the nearest of
 * several. `isSame` is false when it is gone, and what is given is the one in its place.
 */
function sameBlock(before: Block[], index: number, after: Block[]): { block: Block; isSame: boolean } {
  const [start, end] = shared(before, after, (a, b) => a.text === b.text);
  // Counted from the start and from the end, as something may have been added before it or after it.
  const [first, last] = [index, after.length - (before.length - index)];
  if (index < start) return { block: after[first], isSame: true };
  if (index >= before.length - end) return { block: after[last], isSame: true };
  const { text } = before[index];
  let found = { at: Math.min(first, after.length - 1), alike: 0, far: Infinity };
  for (let at = start; at < after.length - end; at += 1) {
    const other = after[at].text;
    const [head, tail] = shared(text, other);
    const alike = other === text ? 1 : (head + tail) / Math.max(text.length, other.length);
    const far = Math.min(Math.abs(at - first), Math.abs(at - last));
    if (alike > ALIKE && (alike > found.alike || (alike === found.alike && far < found.far))) found = { at, alike, far };
  }
  return { block: after[found.at], isSame: found.alike > 0 };
}
/** Part of a paragraph that has to be left for it to be the same one. */
const ALIKE = 0.3;

/** Where `at` of a document is in a later version of it. Never inside another word. */
export function samePlace(before: PmNode, at: number, after: PmNode): number {
  const [blocks, others] = [blocksOf(before), blocksOf(after)];
  const index = blocks.findLastIndex(({ start }) => start <= at);
  if (index < 0 || !others.length) return 0;
  const { block, isSame } = sameBlock(blocks, index, others);
  if (!isSame) return block.start;
  const { start, text } = blocks[index];
  const offset = Math.min(at - start, text.length);
  const [head, tail] = shared(text, block.text);
  if (offset < head || offset === text.length && head === offset) return block.start + offset;
  if (offset >= text.length - tail) return block.start + block.text.length - (text.length - offset);
  // What was around it changed. The start of the word where the change begins.
  let place = head;
  while (place > 0 && /[\p{L}\p{N}]/u.test(block.text[place - 1])) place -= 1;
  return block.start + place;
}
