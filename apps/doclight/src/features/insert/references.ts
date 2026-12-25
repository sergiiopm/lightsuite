/** What a cross reference can point to, and the field it writes. */
import type { EditorState } from "@tiptap/pm/state";
import {
  batch, getBookmarks, getOutline, insertField, listLabelAt, wrapBookmark, type Command,
} from "@/editor/core";
import { documentLanguage, numberAt, parseField, relative, type PageOf } from "./fields";

export type TargetKind = "heading" | "numbered" | "caption" | "bookmark";
export interface Target {
  id: string;
  kind: TargetKind;
  label: string;
  /** Level of a heading, for the indent of the list. */
  level: number;
  /** Text the bookmark covers. */
  from: number;
  to: number;
  /** End of "Figure 1" inside a caption. */
  labelEnd?: number;
  /** Label of the sequence of a caption. */
  sequence?: string;
  name?: string;
  numbered: boolean;
}
export type Show = "text" | "label" | "number" | "page" | "relative";

export function captionLabels(state: EditorState): string[] {
  const found = new Set<string>();
  state.doc.descendants((node) => {
    if (node.type.name === "field" && /^\s*SEQ\s/i.test(node.attrs.instr)) found.add(parseField(node.attrs.instr).argument);
  });
  return [...found];
}

export function getTargets(state: EditorState): Target[] {
  const targets: Target[] = [];
  const headings = new Set<number>();
  for (const { pos, text, level, label } of getOutline(state)) {
    const node = state.doc.nodeAt(pos)!;
    headings.add(pos);
    targets.push({ id: `h${pos}`, kind: "heading", label: [label, text].filter(Boolean).join(" "), level, from: pos + 1, to: pos + 1 + node.content.size, numbered: Boolean(label) });
  }
  state.doc.descendants((node, pos) => {
    if (node.type.name === "sdtBlock" && node.attrs.kind === "toc") return false;
    if (node.type.name !== "paragraph") return true;
    let sequence: string | undefined;
    let labelEnd = 0;
    node.forEach((child, offset) => {
      if (sequence || child.type.name !== "field" || !/^\s*SEQ\s/i.test(child.attrs.instr)) return;
      sequence = parseField(child.attrs.instr).argument;
      labelEnd = pos + 1 + offset + child.nodeSize;
    });
    const range = { from: pos + 1, to: pos + 1 + node.content.size };
    if (sequence) targets.push({ id: `c${pos}`, kind: "caption", label: node.textContent, level: 0, ...range, labelEnd, sequence, numbered: false });
    else if (!headings.has(pos) && node.textContent) {
      const label = listLabelAt(state, pos);
      // A bullet is not a number to refer to.
      if (label && /[\p{L}\p{N}]/u.test(label)) {
        targets.push({ id: `n${pos}`, kind: "numbered", label: `${label} ${node.textContent}`, level: 0, ...range, numbered: true });
      }
    }
    return false;
  });
  for (const { name, from, to } of getBookmarks(state.doc)) {
    if (name && !name.startsWith("_")) {
      targets.push({ id: `b${name}`, kind: "bookmark", label: name, level: 0, from, to, name, numbered: Boolean(numberAt(state, from)) });
    }
  }
  return targets;
}

/** Name of the bookmark that covers a range, adding a hidden one when there is none. */
export function nameFor(state: EditorState, from: number, to: number): { name: string; exists: boolean } {
  const names = getBookmarks(state.doc);
  // Bookmarks at the edges of the paragraph are nodes themselves, so the ends may be a few places apart.
  const same = names.find((bookmark) => /^_(Ref|Toc)/.test(bookmark.name) && bookmark.from >= from && bookmark.to <= to
    && state.doc.textBetween(bookmark.from, bookmark.to) === state.doc.textBetween(from, to));
  if (same) return { name: same.name, exists: true };
  const last = Math.max(100000000, ...names.map(({ name }) => Number(/^_Ref(\d+)$/.exec(name)?.[1] ?? 0)));
  return { name: `_Ref${last + 1}`, exists: false };
}
export const ensureBookmark = (name: string, from: number, to: number): Command => (state, dispatch) => {
  const { tr } = state;
  wrapBookmark(tr, name, from, to);
  dispatch?.(tr);
  return true;
};

export function insertReference(target: Target, show: Show, link: boolean, pageOf: PageOf): Command {
  return (state, dispatch, view) => {
    const to = show === "label" && target.labelEnd ? target.labelEnd : target.to;
    const { name, exists } = target.name ? { name: target.name, exists: true } : nameFor(state, target.from, to);
    const code = show === "page" ? `PAGEREF ${name}` : `REF ${name}${show === "number" ? " \\r" : show === "relative" ? " \\p" : ""}`;
    const instr = `${code}${link ? " \\h" : ""}`;
    const text = show === "relative" ? relative(state.selection.from, target.from, documentLanguage(state))
      : show === "number" ? numberAt(state, target.from) ?? "0"
      : show === "page" ? pageOf(target.from) ?? "1"
      : state.doc.textBetween(target.from, to, " ");
    return batch(...(exists ? [] : [ensureBookmark(name, target.from, to)]), insertField(instr, "ref", text))(state, dispatch, view);
  };
}
