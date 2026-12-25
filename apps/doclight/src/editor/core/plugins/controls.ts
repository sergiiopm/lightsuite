/** Keeps content controls whole, whatever command or browser edit comes, and their locks closed. */
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";
import { respectsLocks } from "../commands/locks";
import { isControl, isMarker, markersIn, type Marker } from "../commands/controls";

interface Block { node: PmNode; pos: number }

function blocksIn(doc: PmNode, from: number, to: number): Block[] {
  const blocks: Block[] = [];
  doc.nodesBetween(Math.max(0, from), Math.min(doc.content.size, to), (node, pos) => {
    if (node.isTextblock) blocks.push({ node, pos });
    return !node.isTextblock;
  });
  return blocks;
}

/** What the transactions changed, as one range: outside it both documents are the same. */
function changedRange(old: PmNode, state: EditorState, maps: Mapping): { old: [number, number]; now: [number, number] } | null {
  let [from, to] = [Infinity, -Infinity];
  for (const map of maps.maps) {
    if (to >= from) [from, to] = [map.map(from, -1), map.map(to, 1)];
    map.forEach((_start, _end, start, end) => {
      from = Math.min(from, start);
      to = Math.max(to, end);
    });
  }
  return to < from ? null : { old: [from, old.content.size - (state.doc.content.size - to)], now: [from, to] };
}

const textblockAt = (doc: PmNode, pos: number): { start: number; end: number } | null => {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).isTextblock) return { start: $pos.start(depth), end: $pos.end(depth) };
  }
  return null;
};

/** Puts back a marker whose other half is still there. The cursor stays inside the control. */
function restore(tr: Transaction, marker: Marker, at: number, isEnd: boolean) {
  const { selection } = tr;
  const inside = selection instanceof TextSelection && selection.empty && selection.head === at;
  tr.insert(at, marker.node);
  if (inside) tr.setSelection(TextSelection.create(tr.doc, isEnd ? at : at + 1));
}

function repair(transactions: readonly Transaction[], old: EditorState, state: EditorState): Transaction | null {
  const maps = new Mapping(transactions.flatMap((tr) => tr.mapping.maps));
  const range = changedRange(old.doc, state, maps);
  if (!range) return null;
  const before = blocksIn(old.doc, ...range.old).map(({ node, pos }) => markersIn(node, pos));
  const blocks = blocksIn(state.doc, ...range.now);
  const now = blocks.map(({ node, pos }) => markersIn(node, pos));
  const count = (list: typeof now) => list.reduce((sum, { pairs, open, close }) => sum + pairs.length + open.length + close.length, 0);
  if (!count(before) && !count(now)) return null;
  // A document can come with halves of its own. Those are not ours to judge.
  if (before.some(({ open, close }) => open.length || close.length)) return null;

  const { tr } = state;
  const at = (pos: number, assoc: number) => tr.mapping.map(maps.map(pos, assoc), assoc);
  let lastEnd = -1;
  for (const { start, end } of before.flatMap(({ pairs }) => pairs).sort((a, b) => a.start.pos - b.start.pos)) {
    const lostStart = maps.mapResult(start.pos, 1).deletedAfter;
    const lostEnd = maps.mapResult(end.pos, 1).deletedAfter;
    if (lostStart === lostEnd) continue;
    const other = textblockAt(tr.doc, lostStart ? at(end.pos, 1) : at(start.pos, 1));
    if (!other) continue;
    if (lostEnd) {
      lastEnd = Math.max(other.start, Math.min(at(end.pos, 1), other.end));
      restore(tr, end, lastEnd, true);
      lastEnd += 1;
    } else {
      restore(tr, start, Math.max(other.start, lastEnd <= other.end ? lastEnd : -1, Math.min(at(start.pos, -1), other.end)), false);
    }
  }

  // Halves in different paragraphs: a control stays in the first one, anything else goes on in the second.
  const loose = blocksIn(tr.doc, range.now[0], tr.mapping.map(range.now[1], 1)).map((block) => ({ block, ...markersIn(block.node, block.pos) }));
  const edits: { pos: number; run: () => void }[] = [];
  const remove = ({ pos }: Marker) => edits.push({ pos, run: () => tr.delete(pos, pos + 1) });
  const insert = (pos: number, node: PmNode) => edits.push({ pos, run: () => tr.insert(pos, node) });
  const waiting: { start: Marker; block: Block }[] = [];
  for (const { block, open, close } of loose) {
    for (const end of close) {
      const first = waiting.pop();
      if (!first) {
        remove(end);
        continue;
      }
      const lineEnd = first.block.pos + first.block.node.nodeSize - 1;
      if (first.start.pos + 1 === lineEnd) {
        remove(first.start);
        insert(block.pos + 1, first.start.node);
        continue;
      }
      insert(lineEnd, end.node);
      if (isControl(first.start.node)) remove(end);
      else insert(block.pos + 1, first.start.node);
    }
    waiting.push(...open.map((start) => ({ start, block })));
  }
  for (const { start } of waiting) remove(start);

  // Joining the paragraphs again joins what was cut.
  if (blocks.length < before.length) {
    for (const { pairs } of loose) {
      for (const { start, end } of pairs) {
        const next = pairs.find((pair) => pair.start.pos === end.pos + 1);
        if (!next || isControl(start.node) || next.start.node.attrs.xml !== start.node.attrs.xml) continue;
        remove(end);
        remove(next.start);
      }
    }
  }
  for (const edit of edits.sort((a, b) => b.pos - a.pos)) edit.run();
  return tr.docChanged ? tr : null;
}

export const controlsPlugin = (): Plugin => new Plugin({
  filterTransaction: respectsLocks,
  appendTransaction(transactions, old, state) {
    if (transactions.some((tr) => tr.docChanged) && !transactions.some(isHistoryTransaction)) {
      const tr = repair(transactions, old, state);
      if (tr) return tr;
    }
    // The arrows would stop on a marker, and the next key would replace it.
    const { selection } = state;
    if (!(selection instanceof NodeSelection) || !isMarker(selection.node)) return null;
    return state.tr.setSelection(TextSelection.create(state.doc, old.selection.head <= selection.from ? selection.to : selection.from));
  },
});
