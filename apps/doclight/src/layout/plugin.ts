import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { DecorationSet, type EditorView } from "@tiptap/pm/view";
import { getParts } from "@/editor/core/parts";
import { getResolver } from "@/editor/core/styles/resolve";
import { drawingsReady, picturesIn } from "@/editor/core/views/drawing";
import type { DocumentParts } from "@/model/document";
import { staticDecorations } from "./decorations";
import { LONG_DOCUMENT, LayoutEngine, PENDING_MIN } from "./engine";
import { installFastDecorations } from "./fast-decorations";
import "./layout.css";
import type { LayoutMeta, LayoutPluginState, PaginationOptions } from "./types";

export const paginationKey = new PluginKey<LayoutPluginState>("doclight-layout");

const engines = new WeakMap<EditorView, LayoutEngine>();

const paragraphProps = (node: PmNode, parts: DocumentParts) => getResolver(parts).resolveParagraph(node.attrs);

function allStatic(doc: PmNode): DecorationSet {
  const found = [];
  let pos = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    found.push(...staticDecorations(node, pos));
    pos += node.nodeSize;
  }
  return DecorationSet.create(doc, found);
}

/** Renews the marks of the top-level blocks that are new in this transaction. */
function apply(tr: Transaction, state: LayoutPluginState): LayoutPluginState {
  let { set } = state;
  if (tr.docChanged) {
    const { doc, before } = tr;
    set = set.map(tr.mapping, doc);
    let from = 0;
    let start = 0;
    const shared = Math.min(doc.childCount, before.childCount);
    while (from < shared && doc.child(from) === before.child(from)) start += doc.child(from++).nodeSize;
    let tail = 0;
    while (tail < shared - from && doc.child(doc.childCount - 1 - tail) === before.child(before.childCount - 1 - tail)) tail += 1;
    let pos = start;
    const add = [];
    for (let index = from; index < doc.childCount - tail; index += 1) {
      const node = doc.child(index);
      add.push(...staticDecorations(node, pos));
      pos += node.nodeSize;
    }
    const old = pos > start
      ? set.find(start, pos, (spec) => spec.dl === "static").filter((item) => item.from >= start && item.to <= pos)
      : [];
    if (old.length) set = set.remove(old);
    if (add.length) set = set.add(doc, add);
  }
  const meta = tr.getMeta(paginationKey) as LayoutMeta | undefined;
  if (meta) {
    if (meta.remove.length) set = set.remove(meta.remove);
    if (meta.add.length) set = set.add(tr.doc, meta.add);
  }
  return set === state.set ? state : { set };
}

export type PaginationConfig = Omit<PaginationOptions, "parts" | "paragraphProps"> &
  Partial<Pick<PaginationOptions, "parts" | "paragraphProps">>;

/** Page view for a Doclight editor. Needs `partsPlugin` unless `parts` is given. */
export function pagination(config: PaginationConfig = {}): Plugin<LayoutPluginState> {
  const options: PaginationOptions = { parts: (state: EditorState) => getParts(state), paragraphProps, ...config };
  let current: LayoutEngine | null = null;
  installFastDecorations();
  return new Plugin<LayoutPluginState>({
    key: paginationKey,
    state: {
      init: (_config, state) => ({ set: allStatic(state.doc) }),
      apply(tr, state) {
        current?.noteTransaction(tr);
        return apply(tr, state);
      },
    },
    props: {
      decorations: (state) => paginationKey.getState(state)?.set,
      // From the first render: something else may ask for a size before the engine exists, and
      // the browser would lay out the whole document. The engine takes the class away.
      attributes: (state): Record<string, string> => {
        const long = !current && state.doc.content.size > LONG_DOCUMENT;
        const pending = current ? current.pending : options.mode !== "web" && (long || state.doc.childCount > PENDING_MIN);
        return pending ? { class: long ? "dl-pending dl-long" : "dl-pending" } : {};
      },
    },
    view(view) {
      const engine = new LayoutEngine(view, paginationKey, options);
      engines.set(view, engine);
      current = engine;
      return {
        update: (next, previous) => engine.update(next, previous),
        destroy() {
          engine.destroy();
          engines.delete(view);
          if (current === engine) current = null;
        },
      };
    },
  });
}

/** The layout of a view that has the pagination plugin. */
export const getLayout = (view: EditorView): LayoutEngine | null => engines.get(view) ?? null;

/** Without news of any picture in this time, the pages go without those that are left. */
const PICTURES_LIMIT = 15_000;

/** Brings the pictures of the copy, also those that the screen has not needed yet. Resolves with how many cannot be drawn. */
async function loadPictures(images: HTMLImageElement[], limit: number): Promise<number> {
  const waiting = new Set<HTMLImageElement>();
  const drawn = (image: HTMLImageElement) => image.complete && image.naturalWidth > 0;
  await new Promise<void>((resolve) => {
    let timer = 0;
    const next = () => {
      clearTimeout(timer);
      if (waiting.size) timer = window.setTimeout(resolve, limit);
      else resolve();
    };
    for (const image of images) {
      if (image.hasAttribute("src") && !image.complete) waiting.add(image);
      const done = () => {
        if (waiting.delete(image)) next();
      };
      image.addEventListener("load", done, { once: true });
      image.addEventListener("error", done, { once: true });
      // The view gives every picture `lazy`, and the copy is far from the window.
      image.loading = "eager";
      image.decoding = "sync";
    }
    next();
  });
  return images.filter((image) => !drawn(image)).length;
}

/**
 * Prints the pages exactly as they are on screen. Resolves when the dialog closes, with how many pictures are missing
 * in them.
 */
export async function printPages(
  view: EditorView, print: () => void | Promise<void> = () => window.print(), limit = PICTURES_LIMIT,
): Promise<number> {
  const layout = getLayout(view);
  if (!layout) throw new Error("The view has no pagination");
  await drawingsReady(limit);
  const root = layout.buildPrint();
  const html = document.documentElement;
  document.body.append(root);
  html.classList.add("dl-printing");
  try {
    const missing = await loadPictures(picturesIn(root), limit);
    await print();
    return missing;
  } finally {
    html.classList.remove("dl-printing");
    root.remove();
  }
}
