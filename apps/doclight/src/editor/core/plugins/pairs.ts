/**
 * Keeps both ends of bookmarks and of fields that go through several paragraphs. A deletion that takes
 * only one end shortens them, as in Word: otherwise the references to the bookmark would break.
 */
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Mapping } from "@tiptap/pm/transform";

interface End { node: PmNode; pos: number; key: string; isStart: boolean }

function endOf(node: PmNode, pos: number): End | null {
  const label = node.type.name === "rawInline" ? String(node.attrs.label) : node.type.name;
  const [, kind, edge] = /^(bookmark|field)(Start|End)$/.exec(label) ?? [];
  return kind ? { node, pos, key: kind === "field" ? kind : `${kind}${node.attrs.id}`, isStart: edge === "Start" } : null;
}

/** Fields have no id, but one inside another is always whole. */
function pairsIn(doc: PmNode): { pairs: { start: End; end: End }[]; loose: Set<number> } {
  const open = new Map<string, End[]>();
  const pairs: { start: End; end: End }[] = [];
  const loose = new Set<number>();
  doc.descendants((node, pos) => {
    const found = endOf(node, pos);
    if (!found) return;
    const waiting = open.get(found.key) ?? [];
    open.set(found.key, waiting);
    if (found.isStart) waiting.push(found);
    else {
      const start = waiting.pop();
      if (start) pairs.push({ start, end: found });
      else loose.add(pos);
    }
  });
  for (const list of open.values()) for (const { pos } of list) loose.add(pos);
  return { pairs, loose };
}

/** Typing never gets past here, so it does not pay for reading the document. */
function losesEnd(transactions: readonly Transaction[]): boolean {
  return transactions.some((tr) => tr.mapping.maps.some((map, index) => {
    let isLost = false;
    map.forEach((from, to) => {
      if (to > from && !isLost) tr.docs[index].nodesBetween(from, to, (node, pos) => { isLost ||= pos >= from && endOf(node, pos) !== null; });
    });
    return isLost;
  }));
}

function repair(transactions: readonly Transaction[], old: EditorState, state: EditorState): Transaction | null {
  if (!losesEnd(transactions)) return null;
  const { loose } = pairsIn(state.doc);
  if (!loose.size) return null;
  const maps = new Mapping(transactions.flatMap((tr) => tr.mapping.maps));
  const { tr } = state;
  for (const { start, end } of pairsIn(old.doc).pairs) {
    const [first, last] = [maps.mapResult(start.pos, 1), maps.mapResult(end.pos, 1)];
    if (first.deletedAfter === last.deletedAfter) continue;
    const kept = first.deletedAfter ? last.pos : first.pos;
    if (!loose.has(kept)) continue;
    const other = tr.mapping.map(kept);
    const lost = first.deletedAfter ? start : end;
    let at = tr.mapping.map(maps.map(lost.pos, lost.isStart ? 1 : -1), lost.isStart ? 1 : -1);
    if (!tr.doc.resolve(at).parent.inlineContent) at = TextSelection.near(tr.doc.resolve(at), lost.isStart ? 1 : -1).from;
    // Nothing between the two ends is left, or what is left is not text.
    if (!tr.doc.resolve(at).parent.inlineContent || (lost.isStart ? at > other : at <= other)) at = lost.isStart ? other : other + 1;
    tr.insert(at, lost.node.mark(lost.node.marks.filter(({ type }) => type.name !== "deletion" && type.name !== "formatChange")));
  }
  return tr.docChanged ? tr.setStoredMarks(state.storedMarks) : null;
}

export const pairsPlugin = (): Plugin => new Plugin({
  appendTransaction: (transactions, old, state) =>
    (transactions.some((tr) => tr.docChanged) && !transactions.some(isHistoryTransaction) ? repair(transactions, old, state) : null),
});
