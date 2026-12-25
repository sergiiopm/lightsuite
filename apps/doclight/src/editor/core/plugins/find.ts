/** Find and replace. Matches are cached per paragraph, so typing with the search open re-reads one paragraph. */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { NodeJson } from "@/model/document";
import { lockTest } from "../commands/locks";
import { TRACK_MARKS } from "../track/rewrite";
import { BlockDecorations, type DrawnBlock } from "./block-decorations";

export interface FindQuery {
  text: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
}
export interface FindMatch {
  from: number;
  to: number;
  /** In the text of a box or a drawing, whose place is this one. It is found and not replaced. */
  isInside?: boolean;
}

export interface FindState {
  query: FindQuery | null;
  /** Set when the regular expression is not valid. */
  error: string | null;
  matches: FindMatch[];
  /** Index of the current match, or -1. */
  current: number;
  decorations: DecorationSet;
}

export const findKey = new PluginKey<FindState>("doclight-find");
const EMPTY: FindState = { query: null, error: null, matches: [], current: -1, decorations: DecorationSet.empty };
/** Beyond about this many, only the matches around the current one are painted. */
const MAX_PAINTED = 2000;

interface Matcher {
  pattern: RegExp;
  cache: WeakMap<PmNode, FindMatch[]>;
  /** Drawing of blocks without the current match. */
  drawn: WeakMap<PmNode, DrawnBlock>;
}
const matchers = new WeakMap<FindQuery, Matcher>();

function compile(query: FindQuery): Matcher {
  let matcher = matchers.get(query);
  if (!matcher) {
    let source = query.regex ? query.text : query.text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&").replace(/ /g, "[ \\u00a0]");
    if (query.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
    matcher = { pattern: new RegExp(source, `gu${query.matchCase ? "" : "i"}`), cache: new WeakMap(), drawn: new WeakMap() };
    matchers.set(query, matcher);
  }
  return matcher;
}

const isDeleted = (node: PmNode) => node.marks.some((mark) => mark.type.name === "deletion");

/** The text that an object has inside: that of a box, or that of a drawing. */
export function textInside({ type, attrs }: PmNode): string {
  if (type.name === "rawInline") return String(attrs.text ?? "");
  if (type.name !== "shape" || !attrs.textDoc) return "";
  const letters = ({ text, content }: NodeJson): string => text ?? (content ?? []).map(letters).join("");
  return (attrs.textDoc as NodeJson).content?.map(letters).join("\n") ?? "";
}

/** Matches in a paragraph, relative to its content. Marks, bookmarks and fields do not interrupt a match. */
function matchParagraph(node: PmNode, matcher: Matcher): FindMatch[] {
  let text = "";
  /** Where each piece of `text` sits in the paragraph. */
  const pieces: { at: number; pos: number; length: number }[] = [];
  const inside: FindMatch[] = [];
  node.descendants((child, pos) => {
    const value = child.isText ? child.text! : child.isLeaf ? child.type.spec.leafText?.(child) ?? (child.type.name.startsWith("bookmark") ? "" : "\uFFFC") : "";
    if (!value || isDeleted(child)) return;
    if (value === "\uFFFC") {
      matcher.pattern.lastIndex = 0;
      for (const [match] of textInside(child).matchAll(matcher.pattern)) if (match) inside.push({ from: pos, to: pos + 1, isInside: true });
    }
    pieces.push({ at: text.length, pos, length: value.length });
    text += value;
  });
  const found: FindMatch[] = [];
  if (text) {
    const place = (index: number, end: boolean) => {
      const piece = pieces.filter((candidate) => (end ? candidate.at < index : candidate.at <= index)).at(-1)!;
      return piece.pos + index - piece.at;
    };
    matcher.pattern.lastIndex = 0;
    for (let match = matcher.pattern.exec(text); match; match = matcher.pattern.exec(text)) {
      if (!match[0]) {
        matcher.pattern.lastIndex += 1;
        continue;
      }
      found.push({ from: place(match.index, false), to: place(match.index + match[0].length, true) });
    }
  }
  return inside.length ? [...found, ...inside].sort((a, b) => a.from - b.from) : found;
}

/** Matches in a top-level block, relative to its start. */
function matchBlock(block: PmNode, matcher: Matcher): FindMatch[] {
  let found = matcher.cache.get(block);
  if (!found) {
    found = [];
    if (block.isTextblock) {
      for (const match of matchParagraph(block, matcher)) found.push({ ...match, from: match.from + 1, to: match.to + 1 });
    } else {
      block.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        for (const match of matchBlock(node, matcher)) found!.push({ ...match, from: pos + 1 + match.from, to: pos + 1 + match.to });
        return false;
      });
    }
    matcher.cache.set(block, found);
  }
  return found;
}

export function findMatches(doc: PmNode, query: FindQuery): FindMatch[] {
  if (!query.text) return [];
  const matcher = compile(query);
  const matches: FindMatch[] = [];
  doc.forEach((block, pos) => {
    for (const match of matchBlock(block, matcher)) matches.push({ ...match, from: pos + match.from, to: pos + match.to });
  });
  return matches;
}

function drawBlock(block: PmNode, matches: FindMatch[], current: number): DrawnBlock {
  return {
    outer: null,
    inner: DecorationSet.create(block, matches.map(({ from, to }, index) =>
      Decoration.inline(from - 1, to - 1, { class: index === current ? "dl-find dl-find-current" : "dl-find" }))),
  };
}

function paint(doc: PmNode, query: FindQuery, current: number): DecorationSet {
  const matcher = compile(query);
  const blocks: (DrawnBlock | null)[] = [];
  let seen = 0;
  doc.forEach((block) => {
    const matches = matchBlock(block, matcher);
    const first = seen;
    seen += matches.length;
    if (!matches.length || seen < current - MAX_PAINTED / 2 || first > Math.max(current, 0) + MAX_PAINTED / 2) {
      blocks.push(null);
    } else if (current >= first && current < seen) {
      blocks.push(drawBlock(block, matches, current - first));
    } else {
      let drawn = matcher.drawn.get(block);
      if (!drawn) matcher.drawn.set(block, (drawn = drawBlock(block, matches, -1)));
      blocks.push(drawn);
    }
  });
  return new BlockDecorations(doc, (index) => blocks[index]);
}

function search(state: EditorState, query: FindQuery | null, near: number): FindState {
  if (!query?.text) return { ...EMPTY, query };
  try {
    const matches = findMatches(state.doc, query);
    const next = matches.findIndex((match) => match.from >= near);
    const current = matches.length ? Math.max(0, next) : -1;
    return { query, error: null, matches, current, decorations: paint(state.doc, query, current) };
  } catch (error) {
    return { ...EMPTY, query, error: (error as Error).message };
  }
}

type Meta = { query: FindQuery | null } | { current: number };

export function findPlugin(): Plugin<FindState> {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: () => EMPTY,
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(findKey) as Meta | undefined;
        if (meta && "query" in meta) return search(state, meta.query, state.selection.from);
        if (meta && !value.query) return value;
        if (meta) return { ...value, current: meta.current, decorations: paint(tr.doc, value.query!, meta.current) };
        if (!tr.docChanged || !value.query?.text || value.error) return value;
        const matches = findMatches(tr.doc, value.query);
        const at = value.matches[value.current];
        const near = at ? tr.mapping.map(at.from) : state.selection.from;
        const next = matches.findIndex((match) => match.from >= near);
        const current = matches.length ? (next < 0 ? 0 : next) : -1;
        return { ...value, matches, current, decorations: paint(tr.doc, value.query, current) };
      },
    },
    props: { decorations: (state) => findKey.getState(state)?.decorations },
  });
}

export const getFind = (state: EditorState): FindState => findKey.getState(state) ?? EMPTY;

/** Starts a search, or ends it with `null`. */
export const setFindQuery = (query: FindQuery | null): Command => (state, dispatch) => {
  dispatch?.(state.tr.setMeta(findKey, { query: query && { ...query } }));
  return true;
};

export function findNext(direction: 1 | -1 = 1): Command {
  return (state, dispatch) => {
    const { matches, current } = getFind(state);
    if (!matches.length) return false;
    const next = (current + direction + matches.length) % matches.length;
    const { from, to } = matches[next];
    dispatch?.(state.tr.setMeta(findKey, { current: next })
      .setSelection(TextSelection.create(state.doc, from, to)).scrollIntoView());
    return true;
  };
}

function replacementFor(state: EditorState, query: FindQuery, match: FindMatch, replacement: string): string {
  if (!query.regex) return replacement;
  const text = state.doc.textBetween(match.from, match.to, undefined, (leaf) => leaf.type.spec.leafText?.(leaf) ?? "");
  // `$1` and friends. Look-around is satisfied by the full paragraph, so only the match itself is rewritten here.
  const { pattern } = compile(query);
  return text.replace(new RegExp(pattern.source, pattern.flags.replace("g", "")), replacement);
}

function replaceMatch(state: EditorState, tr: Transaction, { from, to }: FindMatch, text: string) {
  const marks = (state.doc.nodeAt(from)?.marks ?? []).filter((mark) => !TRACK_MARKS.includes(mark.type.name));
  if (text) tr.replaceWith(from, to, state.schema.text(text, marks));
  else tr.delete(from, to);
}

/** Replaces the current match and moves to the next one. */
export function replaceCurrent(replacement: string): Command {
  return (state, dispatch) => {
    const { matches, current, query } = getFind(state);
    const match = matches[current];
    if (!match || !query) return false;
    if (match.isInside || lockTest(state.doc)(match.from, match.to)) return findNext()(state, dispatch);
    if (dispatch) {
      const { tr } = state;
      const text = replacementFor(state, query, match, replacement);
      replaceMatch(state, tr, match, text);
      tr.setSelection(TextSelection.create(tr.doc, match.from + text.length));
      dispatch(tr.setMeta(findKey, { query }).scrollIntoView());
    }
    return true;
  };
}

/** Replaces every match, except those in locked controls. */
export function replaceAll(replacement: string): Command {
  return (state, dispatch) => {
    const { matches: all, query } = getFind(state);
    const isLocked = lockTest(state.doc);
    const matches = all.filter(({ from, to, isInside }) => !isInside && !isLocked(from, to));
    if (!matches.length || !query) return false;
    if (dispatch) {
      const { tr } = state;
      // From the end, so earlier positions hold and mapping stays cheap with thousands of matches.
      for (let index = matches.length - 1; index >= 0; index -= 1) {
        replaceMatch(state, tr, matches[index], replacementFor(state, query, matches[index], replacement));
      }
      dispatch(tr.setMeta(findKey, { query }));
    }
    return true;
  };
}
