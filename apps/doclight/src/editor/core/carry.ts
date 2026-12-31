/**
 * What an editor has besides its document and its parts, as plain data: what can be undone and the selection. A
 * document takes it to the editor of another window.
 *
 *   const kept = keepState(editor.state);                     // here. From now on it is JSON
 *   editor.view.dispatch(bringState(editor.state, kept));     // there, over the same document
 *
 * prosemirror-history does not give out its classes, so they come from the history of the new editor. If one of its
 * next versions keeps things in another way the document arrives without what can be undone, and `carry.test.ts` fails.
 */
import { GapCursor } from "@tiptap/pm/gapcursor";
import { history } from "@tiptap/pm/history";
import { Fragment, type Node as PmNode } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, TextSelection, type EditorState, type SelectionBookmark, type Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Step, StepMap } from "@tiptap/pm/transform";
import type { NodeJson } from "@/model/document";

/** What is selected, without its document. */
type Place = [kind: "text" | "node" | "cell" | "gap" | "all", anchor: number, head: number];

/** A change to undo, or only how one that cannot be undone moved the text. The first of those undone together has the selection of before. */
interface Entry {
  step?: unknown;
  map?: readonly number[];
  inverted?: boolean;
  selection?: Place;
  mirror?: number;
}

export interface KeptState {
  selection: Place;
  done: Entry[];
  undone: Entry[];
}

// ---------------------------------------------------------------- the selection

const ALL = AllSelection.prototype.getBookmark.call({} as AllSelection);
/** Their classes are not given out either. A selection makes its own from these positions and nothing else. */
const bookmarks = {
  text: (anchor: number, head: number) => TextSelection.prototype.getBookmark.call({ anchor, head } as TextSelection),
  node: (anchor: number) => NodeSelection.prototype.getBookmark.call({ anchor } as NodeSelection),
  cell: (anchor: number, head: number) =>
    CellSelection.prototype.getBookmark.call({ $anchorCell: { pos: anchor }, $headCell: { pos: head } } as unknown as CellSelection),
  gap: (anchor: number) => GapCursor.prototype.getBookmark.call({ anchor } as unknown as GapCursor),
  all: () => ALL,
} satisfies Record<Place[0], (anchor: number, head: number) => SelectionBookmark>;

function placeOf(bookmark: SelectionBookmark): Place {
  if (bookmark === ALL) return ["all", 0, 0];
  const { anchor, head, pos } = bookmark as { anchor?: number; head?: number; pos?: number };
  const kind = (["text", "node", "cell", "gap"] as const).find((name) => bookmark instanceof bookmarks[name](0, 0).constructor);
  const from = anchor ?? pos;
  if (!kind || from === undefined) throw new Error("A selection of another kind");
  return [kind, from, head ?? from];
}

const bookmarkOf = ([kind, anchor, head]: Place): SelectionBookmark => bookmarks[kind](anchor, head);

// ---------------------------------------------------------------- what can be undone

interface Item {
  map: StepMap;
  step?: Step;
  selection?: SelectionBookmark;
  mirrorOffset?: number;
}
interface Items {
  readonly length: number;
  get(at: number): Item;
  slice(from: number, to: number): Items;
  append(items: Item[]): Items;
}
interface Branch {
  items: Items;
  eventCount: number;
  addMaps(maps: StepMap[]): Branch;
}
interface History {
  done: Branch;
  undone: Branch;
}
type Class<T> = new (...given: unknown[]) => T;
const classOf = <T extends object>(one: T) => one.constructor as Class<T>;

const KEY = (history() as unknown as { key: string }).key;
const historyOf = (state: EditorState) => (state as unknown as Record<string, History>)[KEY];

/**
 * Letters that go to the other window, newest first. A long document changed whole many times has more than what is
 * worth waiting for, and there the oldest changes can no longer be undone.
 */
const LIMIT = 24_000_000;

function keepBranch({ items }: Branch, limit: number): Entry[] {
  const kept: Entry[] = [];
  let whole = 0;
  let left = limit;
  for (let at = items.length - 1; at >= 0; at -= 1) {
    const { step, map, selection, mirrorOffset } = items.get(at);
    const { ranges, inverted } = map as unknown as { ranges: readonly number[]; inverted: boolean };
    const entry: Entry = step ? { step: step.toJSON() } : { map: ranges, inverted, mirror: mirrorOffset };
    if (selection) entry.selection = placeOf(selection);
    left -= JSON.stringify(entry).length;
    if (left < 0) break;
    kept.push(entry);
    // Only those that are undone together and are all here.
    if (selection) whole = kept.length;
  }
  return kept.slice(0, whole).reverse();
}

function bringHistory(state: EditorState, kept: KeptState): History {
  const { schema } = state;
  const fresh = historyOf(state);
  const nothing = fresh.done.items.slice(0, 0);
  const [HistoryState, HistoryBranch] = [classOf(fresh), classOf(fresh.done)];
  const HistoryItem = classOf(new HistoryBranch(nothing, 1).addMaps([StepMap.empty]).items.get(0));
  const branch = (entries: Entry[]) => {
    const items = entries.map(({ step, map = [], inverted, selection, mirror }) => {
      const back = step ? Step.fromJSON(schema, step) : undefined;
      // The map of an item goes with the change, and its step is the one that takes it back.
      const moved = back ? back.getMap().invert() : new StepMap(map, inverted);
      return new HistoryItem(moved, back, selection && bookmarkOf(selection), mirror);
    });
    return new HistoryBranch(nothing.append(items), entries.filter((entry) => entry.selection).length);
  };
  // As when the group of changes is closed: what is typed from now on is undone apart.
  return new HistoryState(branch(kept.done), branch(kept.undone), null, 0, -1);
}

/** The selection, and what can be undone and done again. */
export function keepState(state: EditorState, limit = LIMIT): KeptState {
  const { done, undone } = historyOf(state);
  return { selection: placeOf(state.selection.getBookmark()), done: keepBranch(done, limit), undone: keepBranch(undone, limit) };
}

/** Gives them to an editor with that same document. Without what can be undone if it cannot be read. */
export function bringState(state: EditorState, kept: KeptState): Transaction {
  const tr = state.tr.setMeta("addToHistory", false);
  tr.setSelection(bookmarkOf(kept.selection).resolve(tr.doc));
  try {
    tr.setMeta(KEY, { historyState: bringHistory(state, kept) });
  } catch (error) {
    console.error(error);
  }
  return tr;
}

// ---------------------------------------------------------------- another version of the document

/** A version of a document by what it shares with another one: the number that a block has there, or the block. */
export type KeptVersion = (number | NodeJson)[];

/** Blocks that did not change are the same objects in both, and so they are again in `bringVersion`, which makes them quick to compare. */
export function keepVersion(version: PmNode, doc: PmNode): KeptVersion {
  const places = new Map<PmNode, number>();
  doc.forEach((block, _offset, index) => places.set(block, index));
  return version.children.map((block) => places.get(block) ?? (block.toJSON() as NodeJson));
}

export const bringVersion = (kept: KeptVersion, doc: PmNode): PmNode =>
  doc.copy(Fragment.from(kept.map((block) => (typeof block === "number" ? doc.child(block) : doc.type.schema.nodeFromJSON(block)))));
