/** Comments: a mark for the range and an entry in `parts.comments`. Replies share their parent's range. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { TextSelection, type Command, type EditorState } from "@tiptap/pm/state";
import type { Comment, NodeJson } from "@/model/document";
import { getParts, nextId, partsAfter, setPart } from "../parts";
import { wordAt } from "./paragraph";

export interface CommentAuthor { name: string; initials?: string }

const plain = (text: string): NodeJson => ({
  type: "doc",
  content: text.split("\n").map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })),
});

function create(id: string, body: string | NodeJson, author: CommentAuthor, parentId?: string): Comment {
  return {
    id, author: author.name, date: new Date().toISOString(), resolved: false,
    initials: author.initials ?? author.name.split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 3).toUpperCase(),
    doc: typeof body === "string" ? plain(body) : body,
    ...(parentId && { parentId }),
  };
}

export function addComment(body: string | NodeJson, author: CommentAuthor): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection.empty ? wordAt(state) : state.selection;
    if (from === to) return false;
    if (dispatch) {
      const { tr } = state;
      const id = nextId(Object.keys(partsAfter(state, tr).comments), 0);
      setPart(state, tr, ["comments", id], create(id, body, author));
      tr.addMark(from, to, state.schema.marks.comment.create({ id }));
      dispatch(tr.setMeta("skipTracking", true));
    }
    return true;
  };
}

const rootOf = (comments: Record<string, Comment>, id: string): string => {
  let current = id;
  for (let hops = 0; comments[current]?.parentId && hops < 50; hops += 1) current = comments[current].parentId!;
  return current;
};

/** Word keeps one level of replies, so a reply to a reply hangs from the first comment. */
export function replyToComment(id: string, body: string | NodeJson, author: CommentAuthor): Command {
  return (state, dispatch) => {
    const { comments } = getParts(state);
    if (!comments[id]) return false;
    if (dispatch) {
      const { tr } = state;
      const root = rootOf(comments, id);
      const reply = nextId(Object.keys(comments), 0);
      setPart(state, tr, ["comments", reply], create(reply, body, author, root));
      for (const { from, to } of commentRanges(state.doc, root)) tr.addMark(from, to, state.schema.marks.comment.create({ id: reply }));
      dispatch(tr.setMeta("skipTracking", true));
    }
    return true;
  };
}

export function resolveComment(id: string, resolved = true): Command {
  return (state, dispatch) => {
    const { comments } = getParts(state);
    if (!comments[id]) return false;
    dispatch?.(setPart(state, state.tr, ["comments", rootOf(comments, id), "resolved"], resolved));
    return true;
  };
}

/** Deletes a comment and, when it starts a thread, its replies. */
export function deleteComment(id: string): Command {
  return (state, dispatch) => {
    const { comments } = getParts(state);
    if (!comments[id]) return false;
    if (dispatch) {
      const { tr } = state;
      const ids = [id, ...Object.values(comments).filter((comment) => comment.parentId === id).map((comment) => comment.id)];
      for (const item of ids) setPart(state, tr, ["comments", item], undefined);
      state.doc.descendants((node, pos) => {
        for (const mark of node.marks) {
          if (mark.type.name === "comment" && ids.includes(mark.attrs.id)) tr.removeMark(pos, pos + node.nodeSize, mark);
        }
      });
      dispatch(tr.setMeta("skipTracking", true));
    }
    return true;
  };
}

export function commentRanges(doc: PmNode, id: string): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isLeaf || !node.marks.some((mark) => mark.type.name === "comment" && mark.attrs.id === id)) return;
    const last = ranges.at(-1);
    if (last?.to === pos) last.to = pos + node.nodeSize;
    else ranges.push({ from: pos, to: pos + node.nodeSize });
  });
  return ranges;
}

/** Comment ids at the cursor, the innermost range last. */
export function commentsAt(state: EditorState, pos = state.selection.from): string[] {
  const $pos = state.doc.resolve(pos);
  const marks = [...($pos.nodeBefore?.marks ?? []), ...($pos.nodeAfter?.marks ?? [])];
  return [...new Set(marks.filter((mark) => mark.type.name === "comment").map((mark) => String(mark.attrs.id)))];
}

export interface CommentThread {
  comment: Comment;
  replies: Comment[];
  /** Start in the text, or null when the commented text was deleted. */
  pos: number | null;
}

/** Threads in document order. */
export function getCommentThreads(state: EditorState): CommentThread[] {
  const { comments } = getParts(state);
  const positions = new Map<string, number>();
  state.doc.descendants((node, pos) => {
    for (const mark of node.marks) {
      if (mark.type.name === "comment" && !positions.has(mark.attrs.id)) positions.set(mark.attrs.id, pos);
    }
  });
  const all = Object.values(comments);
  return all
    .filter((comment) => !comment.parentId || !comments[comment.parentId])
    .map((comment) => ({
      comment,
      replies: all.filter((reply) => reply.parentId === comment.id).sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "")),
      pos: positions.get(comment.id) ?? null,
    }))
    .sort((a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity));
}

export const goToComment = (id: string): Command => (state, dispatch) => {
  const range = commentRanges(state.doc, id)[0];
  if (!range) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, range.from)).scrollIntoView());
  return true;
};
