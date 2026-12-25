/** The editor of the script: one for each deck, outside React, so a letter draws nothing but itself. */
import { DOMSerializer, Fragment, Slice, type Node } from "prosemirror-model";
import { EditorState, Plugin, PluginKey, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { baseKeymap, selectParentNode } from "prosemirror-commands";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { t } from "@/app/i18n";
import type { SlideInfo, Thing } from "~/app/model";
import { ICONS, type GlyphName } from "~/shell/icons";
import { backspace, breakLine, del, enter, listFromTyping, newSlide, pasteText, shiftLevel, slideAt, startOf } from "./commands";
import { toText } from "./paste";
import { newLineId, runsOf, schema, slideNode, written } from "./schema";

/** Set on changes that come from the engine, which already has them. */
export const FROM_ENGINE = "engine";

export interface ScriptHost {
  slide(id: number): SlideInfo | undefined;
  /** Texts that do not fit even at the smallest size. */
  isFull(id: number): boolean;
  newSlideId(): number;
  changed(transaction: Transaction, before: EditorState): void;
  moved(): void;
  pick(slide: number, thing: Thing): void;
}

/** Every slide and line has a number of its own. In a copy, the first one keeps it, unless it is empty. */
function numbers(host: ScriptHost): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((transaction) => transaction.docChanged) || transactions.some((transaction) => transaction.getMeta(FROM_ENGINE))) return null;
      const seen = new Set<number>();
      const { tr } = state;
      state.doc.descendants((node, pos) => {
        if (node.type !== schema.nodes.slide && node.type !== schema.nodes.line) return false;
        const id = node.attrs.id as number;
        if (id && !seen.has(id)) seen.add(id);
        else {
          const next = node.type === schema.nodes.slide ? host.newSlideId() : newLineId();
          seen.add(next);
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: next });
        }
        return node.type === schema.nodes.slide;
      });
      return tr.docChanged ? tr : null;
    },
  });
}

const looks = new PluginKey<DecorationSet>("looks");
const THINGS: Record<string, { icon: GlyphName; name: () => string }> = {
  pic: { icon: "image", name: () => t("script.picture") }, chart: { icon: "bars", name: () => t("script.chart") }, table: { icon: "table", name: () => t("script.table") },
  grpSp: { icon: "dup", name: () => t("script.group") }, sp: { icon: "shape", name: () => t("script.shape") }, cxnSp: { icon: "shape", name: () => t("script.shape") },
};
export function glyph(name: GlyphName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  for (const [key, kind] of [["h", "hair"], ["s", "ink"], ["k", "stroke"]] as const) {
    const d = (ICONS[name] as { h?: string; s?: string; k?: string })[key];
    if (!d) continue;
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("class", `icon-${kind}`);
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
function thingsOf(host: ScriptHost, { id, things }: SlideInfo): HTMLElement {
  const row = document.createElement("div");
  row.className = "things";
  row.contentEditable = "false";
  for (const thing of things) {
    const { icon, name } = THINGS[thing.kind] ?? { icon: "shape", name: () => t("script.object") };
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    const label = document.createElement("span");
    label.textContent = thing.name || name();
    button.append(glyph(icon), label);
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => host.pick(id, thing));
    row.append(button);
  }
  return row;
}

function tooMuch(): HTMLElement {
  const text = document.createElement("div");
  text.className = "full";
  text.contentEditable = "false";
  text.textContent = t("script.full");
  return text;
}

function decorate(host: ScriptHost, state: EditorState): DecorationSet {
  const found: Decoration[] = [];
  const current = slideAt(state.selection.$head).pos;
  state.doc.forEach((node, pos) => {
    const id = node.attrs.id as number;
    const isCurrent = pos === current;
    const full = host.isFull(id);
    const hidden = host.slide(id)?.hidden;
    if (isCurrent || full || hidden) found.push(Decoration.node(pos, pos + node.nodeSize, { class: `${isCurrent ? "cur" : ""}${full ? " over" : ""}${hidden ? " skip" : ""}` }));
    const head = node.firstChild!;
    if (!head.content.size) found.push(Decoration.node(pos + 1, pos + 1 + head.nodeSize, { class: "nil" }));
    const note = node.lastChild!;
    const noteAt = pos + node.nodeSize - 1 - note.nodeSize;
    if (!note.content.size) found.push(Decoration.node(noteAt, noteAt + note.nodeSize, { class: "nil" }));
    if (full) found.push(Decoration.widget(pos + node.nodeSize - 1, tooMuch, { side: 1, ignoreSelection: true, key: `full-${id}` }));
    const info = host.slide(id);
    if (info?.things.length) {
      found.push(Decoration.widget(noteAt, () => thingsOf(host, info), { side: -1, ignoreSelection: true, key: `things-${id}-${info.things.map((thing) => `${thing.id}.${thing.nth}.${thing.name}`).join()}` }));
    }
  });
  return DecorationSet.create(state.doc, found);
}
const looksPlugin = (host: ScriptHost) => new Plugin<DecorationSet>({
  key: looks,
  state: {
    init: (_config, state) => decorate(host, state),
    apply: (transaction, old, _before, state) => (transaction.docChanged || transaction.selectionSet || transaction.getMeta(looks) ? decorate(host, state) : old),
  },
  props: { decorations: (state) => looks.getState(state) },
});

const KEYS: Record<string, Command> = {
  Enter: enter, "Shift-Enter": breakLine, Backspace: backspace, "Shift-Backspace": backspace, Delete: del, Tab: (state, dispatch) => shiftLevel(1)(state, dispatch) || true,
  "Shift-Tab": (state, dispatch) => shiftLevel(-1)(state, dispatch) || true, "Mod-Enter": newSlide,
};
function onKey(view: EditorView, event: KeyboardEvent): boolean {
  const name = `${event.ctrlKey || event.metaKey ? "Mod-" : ""}${event.shiftKey ? "Shift-" : ""}${event.key}`;
  if (event.altKey) return false;
  if (name === "Mod-a") return (baseKeymap["Mod-a"] as typeof selectParentNode)(view.state, view.dispatch);
  // With Ctrl these remove words, which the browser does well inside a text.
  const command = KEYS[name] ?? (name === "Mod-Backspace" && !view.state.selection.$from.parentOffset ? backspace : undefined);
  return command?.(view.state, view.dispatch, view) ?? false;
}

export class ScriptEditor {
  readonly view: EditorView;
  readonly element = document.createElement("div");
  constructor(readonly host: ScriptHost, slides: readonly SlideInfo[]) {
    this.element.className = "script-page";
    const state = EditorState.create({ doc: schema.node("doc", null, slides.map(slideNode)), plugins: [numbers(host), looksPlugin(host)] });
    this.view = new EditorView(this.element, {
      state: state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2))),
      attributes: { class: "text", role: "textbox", "aria-multiline": "true", "aria-label": t("script.label"), spellcheck: "true" },
      handleKeyDown: onKey,
      handleTextInput: (view, from, to, text) => {
        const tr = listFromTyping(view.state, from, to, text);
        if (tr) view.dispatch(tr);
        return tr !== null;
      },
      handlePaste: (view, event) => {
        const { clipboardData } = event;
        // What was copied here keeps its lists and its bold. From outside only the text comes in.
        if (clipboardData?.getData("text/html").includes("data-slidelight")) return false;
        const tr = pasteText(view.state, clipboardData?.getData("text/plain") ?? "");
        if (tr) view.dispatch(tr.setMeta("paste", true));
        return true;
      },
      handleDrop: () => true,
      clipboardSerializer: new (class extends DOMSerializer {
        serializeFragment(fragment: Fragment, options?: { document?: Document }, target?: HTMLElement | DocumentFragment) {
          const done = super.serializeFragment(fragment, options, target);
          (done.firstChild as HTMLElement | null)?.setAttribute?.("data-slidelight", "");
          return done;
        }
      })(DOMSerializer.nodesFromSchema(schema), DOMSerializer.marksFromSchema(schema)),
      clipboardTextSerializer: (slice) => textOf(slice),
      dispatchTransaction: (transaction) => {
        const before = this.view.state;
        const { state: next, transactions } = before.applyTransaction(transaction);
        this.view.updateState(next);
        if (transactions.some((item) => item.docChanged) && !transaction.getMeta(FROM_ENGINE)) host.changed(transaction, before);
        if (transaction.selectionSet || transaction.docChanged) host.moved();
      },
    });
    // With another size of the window the caret is still in sight.
    let size = 0;
    new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (size && width * height && size !== width * height) this.view.dispatch(this.view.state.tr.scrollIntoView().setMeta(FROM_ENGINE, true));
      size = width * height;
    }).observe(this.element);
  }

  /** Runs a command of the script and leaves the caret there. */
  run(command: Command): boolean {
    const done = command(this.view.state, this.view.dispatch, this.view);
    this.view.focus();
    return done;
  }

  get order(): number[] {
    return this.view.state.doc.children.map((node) => node.attrs.id as number);
  }
  get current(): number {
    return slideAt(this.view.state.selection.$head).node.attrs.id as number;
  }

  /** Puts the caret in a slide: in its title, or in the line that says `text`. */
  goTo(id: number, text?: string): void {
    const { state } = this.view;
    let target: number | null = null;
    state.doc.forEach((node, pos) => {
      if (node.attrs.id !== id) return;
      target = pos + 1 + node.firstChild!.nodeSize - 1;
      if (text) node.forEach((child, offset) => { if (child.type !== schema.nodes.note && squeeze(child.textContent) === squeeze(text)) target = pos + 1 + offset + child.nodeSize - 1; });
    });
    if (target !== null) this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, target)).scrollIntoView());
  }

  /** Where the selection is, by the numbers of slides and lines, so it survives a change of the text. */
  caret(state = this.view.state): string {
    const place = (pos: number) => {
      const $pos = state.doc.resolve(pos);
      const { node, index } = slideAt($pos);
      const block = $pos.depth > 1 ? $pos.parent : node.firstChild!;
      return [node.attrs.id, block.type.name === "line" ? block.attrs.id : block.type.name, $pos.depth > 1 ? $pos.parentOffset : 0, index];
    };
    return JSON.stringify([place(state.selection.anchor), place(state.selection.head)]);
  }

  private place([slide, block, offset]: [number, number | string, number, number]): number | null {
    let found: number | null = null;
    this.view.state.doc.forEach((node, pos) => {
      if (node.attrs.id !== slide) return;
      let end = 1;
      node.forEach((child, at) => {
        const own = child.type.name === "line" ? child.attrs.id === block : child.type.name === block;
        if (own) found = pos + 2 + at + Math.min(offset, child.content.size);
        if (child.type.name !== "note") end = at + child.nodeSize;
      });
      // The line went away: the end of its slide.
      found ??= pos + end;
    });
    return found;
  }

  /** Brings the text to what the engine has. Slides that say the same are not touched. */
  take(order: readonly number[], slides: readonly SlideInfo[], caret: string | null, keep: (id: number) => boolean): void {
    const { state } = this.view;
    const news = new Map(slides.map((slide) => [slide.id, slide]));
    const have = new Map<number, Node>(state.doc.children.map((node) => [node.attrs.id as number, node]));
    const next = order.map((id) => {
      const old = have.get(id);
      const info = news.get(id);
      if (!info || (old && keep(id))) return old ?? slideNode(info ?? { id, title: [], lines: [], notes: "" });
      const fresh = slideNode(info);
      return old && slideNode(written(old)).eq(fresh) ? old : fresh;
    });
    const same = next.length === state.doc.childCount && next.every((node, index) => node === state.doc.child(index));
    if (same && !caret) return void this.redraw();
    const before = caret ?? this.caret();
    if (!same) {
      // Only what differs is written again, so the page stays where it was.
      let start = 0;
      while (start < next.length && start < state.doc.childCount && next[start] === state.doc.child(start)) start += 1;
      let end = 0;
      while (end < next.length - start && end < state.doc.childCount - start && next[next.length - 1 - end] === state.doc.child(state.doc.childCount - 1 - end)) end += 1;
      const tr = state.tr.replace(startOf(state.doc, start), startOf(state.doc, state.doc.childCount - end), new Slice(Fragment.from(next.slice(start, next.length - end)), 0, 0));
      this.view.dispatch(tr.setMeta(FROM_ENGINE, true));
    }
    try {
      const [anchor, head] = JSON.parse(before) as [number, number | string, number, number][];
      const { doc, tr } = this.view.state;
      const at = [this.place(anchor), this.place(head)];
      const fallback = startOf(doc, Math.min(head[3] ?? 0, doc.childCount - 1)) + 2;
      const selection = TextSelection.between(doc.resolve(at[0] ?? at[1] ?? fallback), doc.resolve(at[1] ?? at[0] ?? fallback));
      const moved = tr.setSelection(selection).setMeta(FROM_ENGINE, true);
      this.view.dispatch(caret ? moved.scrollIntoView() : moved);
    } catch {
      // A caret written by nobody we know. The text is right anyway.
    }
    this.redraw();
  }

  /** Something the text does not say changed: what is on a slide, or whether it fits. */
  redraw(): void {
    this.view.dispatch(this.view.state.tr.setMeta(looks, true));
  }

  destroy(): void {
    this.view.destroy();
    this.element.remove();
  }
}
const squeeze = (text: string) => text.replace(/[\s\u200b]+/g, "");

function textOf(slice: Slice): string {
  const { content } = slice;
  if (content.firstChild?.type !== schema.nodes.slide) return content.textBetween(0, content.size, "\n", "\n");
  return toText(content.content.map((node) => {
    const head = node.firstChild;
    const notes = node.lastChild?.type === schema.nodes.note ? node.lastChild.textContent : "";
    return {
      title: head?.type === schema.nodes.title ? runsOf(head) : [], notes,
      lines: node.children.filter((child) => child.type === schema.nodes.line).map((child) => ({ runs: runsOf(child), list: child.attrs.list, level: child.attrs.level })),
    };
  }));
}
