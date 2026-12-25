/** What the margin shows: comment threads and tracked changes, in order. Unchanged blocks are not read again. */
import type { Node as PmNode } from "@tiptap/pm/model";
import type { Command, EditorState } from "@tiptap/pm/state";
import { getChanges, getParts, resolveChanges, type TrackedChange } from "@/editor/core";
import type { Comment } from "@/model/document";

interface Placed { from: number; to: number }
export interface CommentItem extends Placed {
  type: "comment";
  key: string;
  comment: Comment;
  replies: Comment[];
}
export type ChangeKind = "insertion" | "deletion" | "replacement" | "format";
export interface ChangeItem extends Placed {
  type: "change";
  key: string;
  kind: ChangeKind;
  target: TrackedChange["target"];
  /** `kind/id` of every change the note stands for. */
  ids: ReadonlySet<string>;
  author: string;
  date: string | null;
  inserted: string;
  deleted: string;
}
export type ReviewItem = CommentItem | ChangeItem;

interface BlockItems { comments: [id: string, from: number, to: number][]; changes: TrackedChange[] }
const blocks = new WeakMap<PmNode, BlockItems>();

function readBlock(block: PmNode): BlockItems {
  let found = blocks.get(block);
  if (!found) {
    const comments = new Map<string, [string, number, number]>();
    block.descendants((node, pos) => {
      for (const mark of node.marks) {
        if (mark.type.name !== "comment") continue;
        const id = String(mark.attrs.id);
        const range = comments.get(id);
        if (range) range[2] = pos + 1 + node.nodeSize;
        else comments.set(id, [id, pos + 1, pos + 1 + node.nodeSize]);
      }
    });
    // Alone in a document, so its own paragraph mark is read too.
    const alone = block.type.schema.nodes.doc.create(null, block);
    found = { comments: [...comments.values()], changes: getChanges({ doc: alone }) };
    blocks.set(block, found);
  }
  return found;
}

const idOf = (change: TrackedChange) => `${change.kind}/${change.id}`;

/** Pieces of one edit are one note, and new text next to the text it replaces is a replacement. */
function append(items: ChangeItem[], change: TrackedChange): void {
  const last = items.at(-1);
  if (last && last.author === change.author && change.from <= last.to + 2) {
    const sameKind = last.kind === change.kind && (last.target === "row") === (change.target === "row");
    const replaces = change.from === last.to && change.target === "text" && last.target === "text" &&
      ((last.kind === "deletion" && change.kind === "insertion") || (last.kind === "insertion" && change.kind === "deletion"));
    const continues = last.kind === "replacement" && change.from <= last.to && change.kind !== "format" && change.target === "text";
    if (sameKind || replaces || continues) {
      (last.ids as Set<string>).add(idOf(change));
      const gap = change.target === "text" && change.from > last.to ? " " : "";
      if (change.kind === "insertion") last.inserted += gap + change.text;
      if (change.kind === "deletion") last.deleted += gap + change.text;
      last.to = Math.max(last.to, change.to);
      if (replaces) last.kind = "replacement";
      if (change.target === "text") last.target = "text";
      return;
    }
  }
  items.push({
    type: "change", key: `${change.kind}/${change.id}/${change.target}`, kind: change.kind, target: change.target, ids: new Set([idOf(change)]),
    from: change.from, to: change.to, author: change.author, date: change.date,
    inserted: change.kind === "insertion" ? change.text : "", deleted: change.kind === "deletion" ? change.text : "",
  });
}

export function getReviewItems(state: EditorState, options: { resolved?: boolean } = {}): ReviewItem[] {
  const { comments } = getParts(state);
  const ranges = new Map<string, Placed>();
  const changes: ChangeItem[] = [];
  state.doc.forEach((block, pos) => {
    const found = readBlock(block);
    for (const [id, from, to] of found.comments) {
      const range = ranges.get(id);
      if (range) range.to = pos + to;
      else ranges.set(id, { from: pos + from, to: pos + to });
    }
    for (const change of found.changes) append(changes, { ...change, from: pos + change.from, to: pos + change.to });
  });
  // The same change can be in two places, for example around an object.
  const keys = new Map<string, number>();
  for (const change of changes) {
    const count = keys.get(change.key) ?? 0;
    keys.set(change.key, count + 1);
    if (count) change.key += `/${count}`;
  }
  const replies = new Map<string, Comment[]>();
  for (const comment of Object.values(comments)) {
    if (!comment.parentId || !comments[comment.parentId]) continue;
    const list = replies.get(comment.parentId);
    if (list) list.push(comment);
    else replies.set(comment.parentId, [comment]);
  }
  const threads: CommentItem[] = [];
  for (const [id, range] of ranges) {
    const comment = comments[id];
    if (!comment || (comment.parentId && comments[comment.parentId]) || (comment.resolved && !options.resolved)) continue;
    threads.push({
      type: "comment", key: `comment/${id}`, comment, ...range,
      replies: (replies.get(id) ?? []).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")),
    });
  }
  return [...threads, ...changes].sort((a, b) => a.from - b.from || a.to - b.to);
}

/** The narrowest item at a position, so a comment on a word wins over the one on its paragraph. */
export function itemAt(items: readonly ReviewItem[], from: number, to = from): ReviewItem | null {
  let found: ReviewItem | null = null;
  for (const item of items) {
    if (item.from > to) break;
    if (item.to < from) continue;
    if (!found || item.to - item.from < found.to - found.from) found = item;
  }
  return found;
}

export const resolveItem = (item: ChangeItem, accept: boolean): Command =>
  resolveChanges(accept, (change) => item.ids.has(idOf(change)), { from: Math.max(0, item.from - 1), to: item.to });

/** The next item after the selection, going round at the end. */
export function nextItem(items: readonly ReviewItem[], from: number, direction: 1 | -1): ReviewItem | null {
  if (!items.length) return null;
  return direction > 0
    ? items.find((item) => item.from > from) ?? items[0]
    : [...items].reverse().find((item) => item.from < from) ?? items[items.length - 1];
}
