import type { Attrs, Mark, Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { ParagraphChange, ParagraphProps } from "@/model/document";
import { getParts, partsAfter, setPart } from "../parts";
import { PARAGRAPH_KEYS } from "../props";
import { BUILT_IN_STYLES } from "../styles/defaults";
import { getResolver, type StyleResolver, type TableContext } from "../styles/resolve";
import { tableContext } from "../plugins/structure";
import { leaveLocked } from "./controls";
import { SKIP_LOCKS } from "./locks";

export type { Command };

export interface Located {
  node: PmNode;
  pos: number;
}

export const resolverOf = (state: EditorState): StyleResolver => getResolver(getParts(state));

/** Text blocks touched by the selection, in every range of a cell selection. */
export function selectedParagraphs(state: Pick<EditorState, "doc" | "selection">): Located[] {
  const found: Located[] = [];
  const seen = new Set<number>();
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node, pos) => {
      if (!node.isTextblock) return !node.isInline;
      if (!seen.has(pos)) {
        seen.add(pos);
        found.push({ node, pos });
      }
      return false;
    });
  }
  return found;
}

/** Paragraph around the cursor, also when the cursor is inside a field. */
export function paragraphDepth($pos: { depth: number; node(depth: number): PmNode }): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1) if ($pos.node(depth).isTextblock && $pos.node(depth).type.name === "paragraph") return depth;
  return -1;
}

export function currentParagraph(state: Pick<EditorState, "selection">): Located | null {
  const { $from } = state.selection;
  const depth = paragraphDepth($from);
  return depth > 0 ? { node: $from.node(depth), pos: $from.before(depth) } : null;
}

export function tableContextAt(state: EditorState, pos: number, resolver = resolverOf(state)): TableContext | null {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 1; depth -= 1) {
    if ($pos.node(depth).type.name !== "tableCell") continue;
    const table = $pos.node(depth - 2);
    return tableContext(table, $pos.before(depth) - $pos.start(depth - 2), resolver);
  }
  return null;
}

export function setAttrs(tr: Transaction, pos: number, patch: Attrs): Transaction {
  const node = tr.doc.nodeAt(pos);
  if (!node) return tr;
  const changed = Object.entries(patch).some(([key, value]) => JSON.stringify(node.attrs[key]) !== JSON.stringify(value));
  return changed ? tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch }, node.marks) : tr;
}

export const CLEARED_PARAGRAPH: Attrs = Object.fromEntries(PARAGRAPH_KEYS.map((key) => [key, null]));

/** When a paragraph is split, a pending change of format is of both halves and the rest, of the one with the old mark. */
export const formatOnly = (change: ParagraphChange | null): ParagraphChange | null => (change?.format ? { format: change.format } : null);
export function withoutFormat(change: ParagraphChange | null): ParagraphChange | null {
  const { format: _format, ...rest } = change ?? {};
  return Object.keys(rest).length ? rest : null;
}

/** Adds a built-in style to the document the first time a command needs it. */
export function ensureStyle(state: EditorState, tr: Transaction, id: string): string {
  const { styles } = partsAfter(state, tr).styles;
  if (styles[id]) return id;
  const builtIn = BUILT_IN_STYLES[id];
  if (!builtIn) return id;
  // The document may have the same style under a localized id ("Ttulo1", name "heading 1").
  const name = builtIn.name.toLowerCase();
  const existing = Object.values(styles).find((style) => style.type === builtIn.type && style.name.toLowerCase() === name);
  if (existing) return existing.id;
  let { basedOn, next } = builtIn;
  if (basedOn) {
    basedOn = basedOn === "Normal" ? partsAfter(state, tr).styles.defaultParagraphStyle : ensureStyle(state, tr, basedOn);
  }
  if (next === "Normal") next = partsAfter(state, tr).styles.defaultParagraphStyle;
  setPart(state, tr, ["styles", "styles", id], { ...builtIn, basedOn, next, dirty: true });
  return id;
}

export function createParagraph(state: EditorState, attrs: Attrs = {}, content?: PmNode | PmNode[]): PmNode {
  return state.schema.nodes.paragraph.create(attrs, content);
}

/** Marks for text typed at the cursor. */
export function activeMarks(state: Pick<EditorState, "selection" | "storedMarks">): readonly Mark[] {
  return state.storedMarks ?? state.selection.$from.marks();
}

export const CONTENT_MARKS = ["link", "comment", "insertion", "deletion", "formatChange"];
export const withoutContentMarks = (marks: readonly Mark[]) => marks.filter((mark) => !CONTENT_MARKS.includes(mark.type.name));

/** Inserts an inline node with the formatting at the cursor and leaves the cursor after it. */
export function insertInline(state: EditorState, tr: Transaction, node: PmNode, select = false): Transaction {
  const marks = withoutContentMarks(activeMarks(state));
  const { from } = leaveLocked(tr).selection;
  tr.replaceSelectionWith(node.mark(marks), false);
  const at = tr.mapping.map(from, -1);
  if (select && NodeSelection.isSelectable(node) && tr.doc.nodeAt(at)?.type === node.type) {
    tr.setSelection(NodeSelection.create(tr.doc, at));
  } else {
    tr.setStoredMarks(marks);
  }
  return tr.scrollIntoView();
}

export function cursorNear(tr: Transaction, pos: number, bias = 1): Transaction {
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), bias));
}

/** Runs several commands as one transaction, so they are one undo step. Stops at the first that does not apply. */
export function batch(...commands: Command[]): Command {
  return (state, dispatch, view) => {
    const tr = state.tr;
    let current = state;
    for (const command of commands) {
      const applied = command(current, (step) => {
        for (const item of step.steps) tr.step(item);
        if (step.selectionSet) {
          tr.setSelection(step.selection.getBookmark().resolve(tr.doc));
        }
        if (step.getMeta(SKIP_LOCKS)) tr.setMeta(SKIP_LOCKS, true);
        if (step.storedMarksSet) tr.setStoredMarks(step.storedMarks);
        current = current.apply(step);
      }, view);
      if (!applied) return false;
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

export type ParagraphPatch = { [K in keyof ParagraphProps]?: ParagraphProps[K] | null };
