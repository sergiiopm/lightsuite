/** The editor of the script: one for each deck, outside React, so a letter draws nothing but itself. */
import { THINGS } from "./things";
import { DOMSerializer, Fragment, Slice, type Node } from "prosemirror-model";
import { EditorState, NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { baseKeymap, selectParentNode } from "prosemirror-commands";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import { t } from "@/app/i18n";
import type { PictureInfo, Section, SlideInfo, TextAt, Thing } from "~/app/model";
import { ICONS, type GlyphName } from "~/shell/icons";
import { addressIn, APART, backspace, breakLine, del, endingAt, enter, isBare, isWide, linkFromTyping, listFromTyping, newSlide, notesOf, paste, pictureIn, removed, setLink, shiftLevel, slideAt, startOf, tab, typed } from "./commands";
import { clipOf, deckOf, readHtml, readOwn } from "./html";
import { parseText, toText, type Pasted, type PlainLine } from "./paste";
import { isItem, itemsIn, lineNode, newLineId, runsOf, schema, slideNode, spareIn, written } from "./schema";
import { FROM_ENGINE, SPARE, spareLine } from "./spare";

export interface ScriptHost {
  slide(id: number): SlideInfo | undefined;
  /** Texts that do not fit even at the smallest size. */
  isFull(id: number): boolean;
  newSlideId(): number;
  changed(transaction: Transaction, before: EditorState): void;
  moved(): void;
  pick(slide: number, thing: Thing): void;
  /** Whose pictures these are, for what is copied from one deck to another. */
  readonly key: string;
  /** What the engine knows of the picture of a line. */
  picture(line: number): PictureInfo | undefined;
  pictureUrl(part: string): string;
  openPicture(): void;
  /** Pictures that were in what was pasted and are not at hand. */
  leftPictures(): void;
  /** What a link says of itself, and going where it goes. */
  linkName(href: string): string;
  follow(href: string): void;
  /** These lines were copied, with this key. */
  copied(key: string, lines: number[]): void;
  /** Pictures of another deck, as pairs of the line there and the new one here. Answers the new ones there are. */
  adopt(key: string, lines: [number, number][]): Promise<ReadonlySet<number>>;
  /** Names that go above a slide. */
  headers(slide: number): readonly Section[];
  header(section: Section): HTMLElement;
  /** Shapes from a slide. False when it is something else. */
  pasteShapes(html: string): boolean;
}

/** How long and how far a second click can be from the first one. */
const [TWICE, NEAR] = [500, 4];

/** Some letters of a text of a slide, as the engine tells them. */
export interface Spot { slide: number; text: TextAt; from: number; to: number }

/** Every slide and line has a number of its own. In a copy, the first one keeps it, unless it is empty. */
function numbers(host: ScriptHost): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((transaction) => transaction.docChanged) || transactions.some((transaction) => transaction.getMeta(FROM_ENGINE))) return null;
      const seen = new Set<number>();
      const { tr } = state;
      state.doc.descendants((node, pos) => {
        if (node.type !== schema.nodes.slide && !isItem(node)) return false;
        const id = node.attrs.id as number;
        if (id && !seen.has(id)) seen.add(id);
        else {
          const next = node.type === schema.nodes.slide ? host.newSlideId() : newLineId();
          seen.add(next);
          // A picture has no text to keep, and one selected stays so.
          if (node.type === schema.nodes.picture) tr.setNodeAttribute(pos, "id", next);
          else tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: next });
        }
        return node.type === schema.nodes.slide;
      });
      return tr.docChanged ? tr : null;
    },
  });
}

/** What a picture shows in the script. When it changes, its view is drawn again. */
const infoOf = (host: ScriptHost, { attrs }: Node) => host.picture(attrs.id as number) ?? host.picture(attrs.of as number);
class PictureView {
  readonly dom = document.createElement("div");
  private readonly image = document.createElement("img");
  private readonly text = document.createElement("span");
  constructor(private node: Node, private readonly host: ScriptHost) {
    this.dom.className = "pic";
    this.image.alt = "";
    this.image.draggable = false;
    this.image.decoding = "async";
    this.dom.append(this.image, this.text);
    this.draw();
  }
  private draw(): void {
    const info = infoOf(this.host, this.node);
    const source = info?.part ? this.host.pictureUrl(info.part) : "";
    if (source && this.image.getAttribute("src") !== source) this.image.src = source;
    this.image.hidden = !source;
    this.text.textContent = info?.alt || info?.name || t("script.picture");
    this.text.toggleAttribute("data-named", !info?.alt);
  }
  update(node: Node): boolean {
    if (node.type !== schema.nodes.picture) return false;
    this.node = node;
    this.draw();
    return true;
  }
  ignoreMutation(): boolean {
    return true;
  }
}

interface Looks { set: DecorationSet; /** The slide that shows where to write. */ open: number }
const looks = new PluginKey<Looks>("looks");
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
    const { icon, name } = THINGS[thing.kind] ?? THINGS.other;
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

/** `before`: the slide that was open, while nothing may move. */
function decorate(host: ScriptHost, state: EditorState, away: ReadonlySet<string>, before?: number): Looks {
  const found: Decoration[] = [];
  const { pos: current, node: { attrs } } = slideAt(state.selection.$head);
  const open = before ?? attrs.id as number;
  state.doc.forEach((node, pos) => {
    const id = node.attrs.id as number;
    const isCurrent = pos === current;
    const full = host.isFull(id);
    for (const section of host.headers(id)) found.push(Decoration.widget(pos, () => host.header(section), { side: -1, ignoreSelection: true, stopEvent: () => true, key: `section-${section.id}-${section.name}` }));
    if (away.has(`s${id}`)) found.push(Decoration.node(pos, pos + node.nodeSize, { class: "away" }));
    if (away.size) node.forEach((child, offset) => { if (away.has(`l${child.attrs.id}`)) found.push(Decoration.node(pos + 1 + offset, pos + 1 + offset + child.nodeSize, { class: "away" })); });
    const hidden = host.slide(id)?.hidden;
    const names = [isCurrent && "cur", id === open && "open", full && "over", hidden && "skip"].filter(Boolean).join(" ");
    if (names) found.push(Decoration.node(pos, pos + node.nodeSize, { class: names }));
    const head = node.firstChild!;
    const textAt = pos + 1 + head.nodeSize;
    if (!head.content.size) found.push(Decoration.node(pos + 1, textAt, { class: "nil" }));
    const spare = spareIn(node);
    if (spare) found.push(Decoration.node(textAt, textAt + spare.nodeSize, { class: "nil" }));
    node.forEach((child, offset) => {
      if (child.type !== schema.nodes.picture) return;
      const shown = infoOf(host, child);
      found.push(Decoration.node(pos + 1 + offset, pos + 2 + offset, { "data-shown": shown ? `${shown.part} ${shown.alt}` : "" }));
    });
    const { note, at: noteAt } = notesOf({ node, pos });
    if (!note.content.size) found.push(Decoration.node(noteAt, noteAt + note.nodeSize, { class: "nil" }));
    if (full) found.push(Decoration.widget(pos + node.nodeSize - 1, tooMuch, { side: 1, ignoreSelection: true, key: `full-${id}` }));
    const info = host.slide(id);
    if (info?.things.length) {
      found.push(Decoration.widget(noteAt, () => thingsOf(host, info), { side: -1, ignoreSelection: true, key: `things-${id}-${info.things.map((thing) => `${thing.id}.${thing.nth}.${thing.name}`).join()}` }));
    }
  });
  return { set: DecorationSet.create(state.doc, found), open };
}
const looksPlugin = (host: ScriptHost, away: () => ReadonlySet<string>, held: () => boolean) => new Plugin<Looks>({
  key: looks,
  state: {
    init: (_config, state) => decorate(host, state, away()),
    apply: (transaction, old, _before, state) => (transaction.docChanged || transaction.selectionSet || transaction.getMeta(looks) ? decorate(host, state, away(), held() ? old.open : undefined) : old),
  },
  props: { decorations: (state) => looks.getState(state)?.set },
});

/** What ends a word may end an address. */
const after = (command: Command): Command => (state, dispatch, view) => {
  const link = state.selection.empty ? linkFromTyping(state) : null;
  if (link && view) view.dispatch(link);
  return command(view?.state ?? state, dispatch, view);
};
const KEYS: Record<string, Command> = {
  Enter: after(enter), "Shift-Enter": after(breakLine), Backspace: backspace, "Shift-Backspace": backspace, Delete: del, Tab: tab,
  "Shift-Tab": (state, dispatch) => shiftLevel(-1)(state, dispatch) || true, "Mod-Enter": newSlide,
};
function onKey(view: EditorView, event: KeyboardEvent): boolean {
  const name = `${event.ctrlKey || event.metaKey ? "Mod-" : ""}${event.shiftKey ? "Shift-" : ""}${event.key}`;
  if (event.altKey) return false;
  if (name === "Mod-a") return (baseKeymap["Mod-a"] as typeof selectParentNode)(view.state, view.dispatch);
  // With Ctrl these remove words, which the browser does well inside a text.
  const { empty, $from } = view.state.selection;
  const command = KEYS[name] ?? (name === "Mod-Backspace" && (!empty || !$from.parentOffset) ? backspace
    : name === "Mod-Delete" && (!empty || $from.parentOffset === $from.parent.content.size) ? del : undefined);
  if (command?.(view.state, view.dispatch, view)) return true;
  return !event.isTrusted && !view.composing && byHand(view, event);
}

const STEPS: Record<string, [string, string]> = {
  ArrowLeft: ["left", "character"], ArrowRight: ["right", "character"], ArrowUp: ["backward", "line"], ArrowDown: ["forward", "line"], Home: ["backward", "lineboundary"], End: ["forward", "lineboundary"],
  Backspace: ["backward", "character"], Delete: ["forward", "character"],
};
/** A key that waited for something is repeated by the page, and the browser does nothing with it by itself. */
function byHand(view: EditorView, { key, ctrlKey, shiftKey }: KeyboardEvent): boolean {
  const step = STEPS[key];
  const now = view.dom.ownerDocument.getSelection();
  if (!step || !now) return false;
  const erases = key === "Backspace" || key === "Delete";
  const [way, size] = ctrlKey ? [step[0], /^(Home|End)$/.test(key) ? "documentboundary" : "word"] : step;
  now.modify(erases || shiftKey ? "extend" : "move", way as "left", size as "word");
  look(view);
  if (erases) view.dispatch(removed(view.state).scrollIntoView());
  return true;
}

/**
 * What does not come from a key: dead keys that end in two letters, the panel of emoji, dictation, or a
 * keyboard of the screen. Inside one text the browser does it and the editor reads it. Over several it would
 * leave pieces of page that nobody asked for.
 */
function onInput(view: EditorView, event: InputEvent): boolean {
  const { inputType, data } = event;
  // Undoing is of the whole deck, and styles have their own commands.
  if (/^(history|format)/.test(inputType)) return true;
  const { state } = view;
  if (event.isComposing || !event.cancelable) return false;
  if (/^delete/.test(inputType) && !/Cut|Drag/.test(inputType)) {
    const { empty, $from } = state.selection;
    if (!empty) view.dispatch(removed(state).scrollIntoView());
    else if (/Backward$/.test(inputType) && !$from.parentOffset) backspace(state, view.dispatch);
    else if (/Forward$/.test(inputType) && $from.parentOffset === $from.parent.content.size) del(state, view.dispatch);
    else return false;
    return true;
  }
  if (/^insert(Text|ReplacementText)$/.test(inputType) && data && (isWide(state) || pictureIn(state))) {
    view.dispatch(typed(state, data));
    return true;
  }
  if (inputType === "insertParagraph") return enter(state, view.dispatch);
  if (inputType === "insertLineBreak") return breakLine(state, view.dispatch);
  return false;
}

/**
 * The browser says that the caret moved a little later, and a fast hand is faster: the next key would find
 * the selection as it was. So it is asked for before each thing that uses it.
 */
function look(view: EditorView): boolean {
  if (!view.composing) document.dispatchEvent(new Event("selectionchange"));
  return false;
}

export class ScriptEditor {
  readonly view: EditorView;
  readonly element = document.createElement("div");
  constructor(readonly host: ScriptHost, slides: readonly SlideInfo[]) {
    this.element.className = "script-page";
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const editor = this;
    const held = () => this.held !== null;
    const state = EditorState.create({ doc: schema.node("doc", null, slides.map(slideNode)), plugins: [numbers(host), spareLine(held), looksPlugin(host, () => this.away, held)] });
    const ready = (view: EditorView) => {
      look(view);
      this.held?.abort();
      return false;
    };
    this.view = new EditorView(this.element, {
      state: state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2))),
      attributes: { class: "text", role: "textbox", "aria-multiline": "true", "aria-label": t("script.label") },
      nodeViews: { picture: (node) => new PictureView(node, host) },
      markViews: {
        link: (mark) => {
          const dom = document.createElement("span");
          dom.className = "link";
          dom.dataset.href = mark.attrs.href as string;
          // The title of a slide may be another one by then.
          dom.addEventListener("pointerover", () => Object.assign(dom.dataset, { tip: host.linkName(mark.attrs.href as string), key: t("links.open") }));
          return { dom, ignoreMutation: ({ type }) => type === "attributes" };
        },
      },
      // A click below the texts goes on with the slide, and only with its notes when they say something.
      createSelectionBetween: (_view, $anchor, $head) => {
        const slide = $anchor.pos === $head.pos ? endingAt($head) : null;
        if (!slide || notesOf(slide).note.content.size) return null;
        return isBare(slide.node) ? TextSelection.create($head.doc, slide.pos + 2) : Selection.near($head.doc.resolve(notesOf(slide).at), -1);
      },
      handleClick: (view, pos, event) => {
        const link = event.ctrlKey && event.button === 0 ? (event.target as Element).closest<HTMLElement>(".link") : null;
        if (link) {
          host.follow(link.dataset.href!);
          return true;
        }
        // A slide that only has a title and was not open has no line to go on with yet.
        const slide = endingAt(view.state.doc.resolve(pos));
        if (!slide || notesOf(slide).note.content.size || isBare(slide.node) || slide.node.children.some(isItem)) return false;
        const { at } = notesOf(slide);
        const tr = view.state.tr.insert(at, lineNode([]));
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).setMeta(SPARE, true));
        this.held?.abort();
        return true;
      },
      handleKeyDown: onKey,
      handleDoubleClickOn: (_view, _pos, node) => {
        if (node.type !== schema.nodes.picture) return false;
        host.openPicture();
        return true;
      },
      handleTextInput: (view, from, to, text) => {
        if (pictureIn(view.state) || isWide(view.state)) {
          view.dispatch(typed(view.state, text));
          return true;
        }
        const tr = listFromTyping(view.state, from, to, text);
        if (tr) view.dispatch(tr);
        if (tr) return true;
        if (text !== " " || from !== to || !linkFromTyping(view.state, from)) return false;
        view.dispatch(view.state.tr.insertText(text).scrollIntoView());
        view.dispatch(linkFromTyping(view.state, from)!);
        return true;
      },
      handlePaste: (_view, event) => {
        this.paste(event.clipboardData!);
        return true;
      },
      handleDOMEvents: {
        mousedown: (_view, event) => this.hold(event),
        keydown: ready, cut: ready, copy: ready, paste: ready,
        beforeinput: (view, event) => {
          ready(view);
          const done = onInput(view, event);
          if (done) event.preventDefault();
          return done;
        },
        // The letters that are being put together need a place of their own before the browser starts.
        compositionstart: (view) => {
          ready(view);
          if (isWide(view.state) || pictureIn(view.state)) view.dispatch(typed(view.state, ""));
          return false;
        },
      },
      handleDrop: () => true,
      clipboardSerializer: new (class extends DOMSerializer {
        serializeFragment(fragment: Fragment, options?: { document?: Document }, target?: HTMLElement | DocumentFragment) {
          const done = super.serializeFragment(fragment, options, target);
          const first = done.firstChild as HTMLElement | null;
          first?.setAttribute?.("data-slidelight", host.key);
          const pictures: number[] = [];
          fragment.descendants((node) => { if (node.type === schema.nodes.picture) pictures.push(node.attrs.id as number); });
          if (pictures.length && !target) {
            const key = crypto.randomUUID();
            first?.setAttribute?.("data-clip", key);
            host.copied(key, pictures);
          }
          const { $from, $to } = editor.view.state.selection;
          first?.setAttribute?.("data-ends", [$from.parentOffset > 0 && $from.depth > 1, $to.parentOffset < $to.parent.content.size && $to.depth > 1].map((inside) => (inside ? "in" : "out")).join(" "));
          return done;
        }
      })(DOMSerializer.nodesFromSchema(schema), {
        ...DOMSerializer.marksFromSchema(schema),
        // Elsewhere it is a link like any other.
        link: ({ attrs: { href } }) => ["a", { href: href as string, ...(/^#/.test(href as string) && { "data-jump": (href as string).slice(1) }) }, 0],
      }),
      clipboardTextSerializer: (slice) => textOf(slice),
      dispatchTransaction: (transaction) => {
        const before = this.view.state;
        // What is cut over several texts leaves the same as what is deleted.
        if (transaction.getMeta("uiEvent") === "cut" && isWide(before)) transaction = removed(before).setMeta("uiEvent", "cut");
        const { state: next, transactions } = before.applyTransaction(transaction);
        this.view.updateState(next);
        if (transactions.some((item) => item.docChanged && !item.getMeta(SPARE)) && !transaction.getMeta(FROM_ENGINE)) host.changed(transaction, before);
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

  private held: AbortController | null = null;
  /**
   * Opening a slide shows its empty places and hides those of the one before, which moves the text. Under a
   * button that is down a hand that trembles would select what comes to it, and the second click of a double
   * one would go to another word. So it waits for the hand to go away, for a key, or for half a second.
   */
  private hold({ clientX, clientY }: MouseEvent): false {
    this.held?.abort("again");
    const held = this.held = new AbortController();
    const { signal } = held;
    let timer = 0;
    window.addEventListener("mouseup", () => { timer = window.setTimeout(() => held.abort(), TWICE); }, { signal });
    window.addEventListener("pointermove", ({ buttons, clientX: x, clientY: y }) => { if (!buttons && Math.hypot(x - clientX, y - clientY) > NEAR) held.abort(); }, { signal });
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      if (signal.reason === "again") return;
      this.held = null;
      this.redraw();
    });
    return false;
  }

  /** What is on the clipboard goes in where the caret is. */
  private paste(data: DataTransfer): void {
    const html = data.getData("text/html");
    const text = data.getData("text/plain");
    if (this.host.pasteShapes(html)) return;
    const from = deckOf(html);
    let read: Pasted = from === null ? { slides: [] } : readOwn(html);
    // Code is copied with the colors of its editor, line by line. The text says it better.
    const address = from === null ? addressIn(text) : null;
    if (address && !this.view.state.selection.empty && !isWide(this.view.state) && setLink(address)(this.view.state, this.view.dispatch, this.view)) return;
    if (from === null && html && !data.types.includes("vscode-editor-data")) read = readHtml(html);
    // The browser may have copied its title. Without one, it says itself.
    if (address && !read.slides.some(({ title, lines }) => title || lines.some(({ text: said }) => said !== text.trim()))) {
      read = { slides: [{ lines: [{ text: text.trim(), runs: [{ text: text.trim(), link: address }], list: "none", level: 0 }], notes: "" }] };
    }
    // The slides of another deck are not here.
    if (from !== null && from !== this.host.key) for (const run of read.slides.flatMap(({ title = [], lines }) => [...title, ...lines.flatMap(({ runs = [] }) => runs)])) if (run.link?.startsWith("#")) delete run.link;
    const lines = read.slides.flatMap((slide) => slide.lines).filter((line) => line.picture !== undefined);
    if (from !== null && from !== this.host.key && lines.length) return void this.bring(read, lines, clipOf(html), text);
    this.put(read, text);
  }
  /** Pictures of another deck get lines of this one before they are here. */
  private async bring(read: Pasted, lines: PlainLine[], key: string, text: string): Promise<void> {
    const pairs = [...new Set(lines.map((line) => line.picture!))].map((line): [number, number] => [line, newLineId()]);
    const here = await this.host.adopt(key, pairs);
    const numbers = new Map(pairs);
    for (const line of lines) line.picture = numbers.get(line.picture!);
    if (here.size < pairs.length) {
      for (const slide of read.slides) slide.lines = slide.lines.filter((line) => line.picture === undefined || here.has(line.picture));
      this.host.leftPictures();
    }
    this.put(read, text);
  }
  private put(read: Pasted, text: string): void {
    const { state } = this.view;
    if (!read.slides.length) read = { slides: parseText(text) };
    const tr = paste(state, read, text);
    if (tr) this.view.dispatch(tr.setMeta("paste", true));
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

  /** The line of the picture that is selected. */
  get picture(): number | null {
    return (pictureIn(this.view.state)?.node.attrs.id as number | undefined) ?? null;
  }
  /** The last line at or above the caret that says something, where a picture would go. Zero is before all of them. */
  get line(): number | undefined {
    const { $head } = this.view.state.selection;
    const { node } = slideAt($head);
    const index = $head.depth ? $head.index(1) : 0;
    // From the title or the notes it goes at the end.
    if (!isItem(node.child(Math.min(index, node.childCount - 1)))) return undefined;
    return (node.children.slice(1, index + 1).reverse().find((child) => child.type === schema.nodes.picture || child.content.size)?.attrs.id as number | undefined) ?? 0;
  }
  /** Selects the picture of a line. */
  selectPicture(line: number): void {
    const { state } = this.view;
    state.doc.descendants((node, pos) => {
      if (node.type === schema.nodes.picture && node.attrs.id === line) this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(state.doc, pos)).scrollIntoView());
      return node.type === schema.nodes.slide;
    });
  }

  // ---------------------------------------------------------------- moving by hand

  /** What is being carried, by its letter and its number: "s256" a slide, and "l12" a line. */
  private away: ReadonlySet<string> = new Set();
  carry(names: readonly string[]): void {
    this.away = new Set(names);
    this.redraw();
  }
  /** What an element of the page is. */
  nodeOf(element: Element): { slide: number; line: number | null } | null {
    const $pos = this.view.state.doc.resolve(this.view.posAtDOM(element, 0));
    const at = slideAt($pos);
    // A picture has nothing inside, so the place is the one before it.
    const node = $pos.depth > 1 ? $pos.parent : $pos.nodeAfter;
    return { slide: at.node.attrs.id as number, line: node && isItem(node) ? node.attrs.id as number : null };
  }
  private get reach(): [number, number] | null {
    const { selection } = this.view.state;
    return isWide(this.view.state) ? [selection.from, selection.to] : null;
  }
  /** The slide, or all the selected ones when it is one of them. */
  slidesWith(id: number): number[] {
    const { doc } = this.view.state;
    const [from, to] = this.reach ?? [0, 0];
    const all: number[] = [];
    if (to) doc.nodesBetween(from, to, (node) => { if (node.type === schema.nodes.slide) all.push(node.attrs.id as number); return false; });
    return all.length > 1 && all.includes(id) ? all : [id];
  }
  /** The line with what hangs from it, or all the selected ones when it is one of them. */
  linesWith(id: number): number[] {
    const { doc } = this.view.state;
    const [from, to] = this.reach ?? [0, 0];
    const all: number[] = [];
    if (to) doc.nodesBetween(from, to, (node, _pos, parent) => { if (isItem(node) && node !== spareIn(parent!)) all.push(node.attrs.id as number); return node.type === schema.nodes.slide; });
    if (all.length > 1 && all.includes(id)) return all;
    const items = doc.children.map((node) => node.children.filter(isItem)).find((list) => list.some((node) => node.attrs.id === id)) ?? [];
    const at = items.findIndex((node) => node.attrs.id === id);
    let end = at + 1;
    if (items[at]?.attrs.list && items[at].attrs.list !== "none") while (end < items.length && items[end].attrs.list !== "none" && (items[end].attrs.level as number) > (items[at].attrs.level as number)) end += 1;
    return items.slice(at, end).map((node) => node.attrs.id as number);
  }
  /** Puts other slides in the place of these, and the caret in the text it was in. */
  private rebuild(next: readonly Node[]): void {
    const { doc, tr } = this.view.state;
    const old = doc.children;
    let start = 0;
    while (start < next.length && start < old.length && next[start] === old[start]) start += 1;
    let end = 0;
    while (end < next.length - start && end < old.length - start && next[next.length - 1 - end] === old[old.length - 1 - end]) end += 1;
    if (start === next.length && start === old.length) return;
    const [anchor, head] = JSON.parse(this.caret()) as [number, number | string, number, number][];
    const picture = pictureIn(this.view.state) !== null;
    tr.replaceWith(startOf(doc, start), startOf(doc, old.length - end), next.slice(start, next.length - end));
    const [from, to] = [this.place(anchor, tr.doc), this.place(head, tr.doc)];
    if (from !== null && to !== null) tr.setSelection(picture ? NodeSelection.create(tr.doc, from) : TextSelection.between(tr.doc.resolve(from), tr.doc.resolve(to)));
    this.view.dispatch(tr.setMeta(APART, true).scrollIntoView());
  }
  /** `before`: the slide that is below them after it. Nothing is the end. */
  moveSlides(ids: readonly number[], before: number | null): void {
    const all = this.view.state.doc.children;
    const isOne = (node: Node) => ids.includes(node.attrs.id as number);
    const rest = all.filter((node) => !isOne(node));
    const at = before === null ? rest.length : rest.findIndex((node) => node.attrs.id === before);
    if (at >= 0) this.rebuild([...rest.slice(0, at), ...all.filter(isOne), ...rest.slice(at)]);
  }
  /** `before`: the line of that slide that is below them after it. Nothing is its end. */
  moveLines(ids: readonly number[], slide: number, before: number | null): void {
    if (before !== null && ids.includes(before)) {
      // Let go on itself: the first one below that stays.
      const items = this.view.state.doc.children.find((node) => node.attrs.id === slide)!.children.filter(isItem);
      const from = items.findIndex((node) => node.attrs.id === before);
      before = (items.slice(from).find((node) => !ids.includes(node.attrs.id as number))?.attrs.id as number | undefined) ?? null;
    }
    const isOne = (node: Node) => isItem(node) && ids.includes(node.attrs.id as number);
    const moved = this.view.state.doc.children.flatMap((node) => node.children.filter(isOne));
    this.rebuild(this.view.state.doc.children.map((node) => {
      const own = node.attrs.id === slide;
      if (!own && !node.children.some(isOne)) return node;
      const spare = own ? spareIn(node) : null;
      const rest = node.children.filter((child) => !isOne(child) && child !== spare);
      if (own) rest.splice(before === null ? rest.length - 1 : rest.findIndex((child) => isItem(child) && child.attrs.id === before), 0, ...moved);
      const fresh = node.copy(Fragment.from(rest));
      return fresh.eq(node) ? node : fresh;
    }));
  }
  /** Moves what is selected among the lines, from one slide to the next too. */
  stepLines(by: 1 | -1): boolean {
    const { doc, selection } = this.view.state;
    const all: number[] = [];
    doc.nodesBetween(selection.from, Math.max(selection.to, selection.from + 1), (node, _pos, parent) => { if (isItem(node) && node !== spareIn(parent!)) all.push(node.attrs.id as number); return node.type === schema.nodes.slide; });
    if (!all.length) return false;
    const ids = all.length === 1 ? this.linesWith(all[0]) : all;
    const places = doc.children.flatMap((node) => [...node.children.filter(isItem).map((child) => ({ slide: node.attrs.id as number, line: child.attrs.id as number | null })), { slide: node.attrs.id as number, line: null }]);
    const first = places.findIndex(({ line }) => line !== null && ids.includes(line));
    const last = places.findLastIndex(({ line }) => line !== null && ids.includes(line));
    const to = by < 0 ? places[first - 1] : places[last + 1].line === null ? places[last + 2] : places[last + 2];
    if (!to) return false;
    this.moveLines(ids, to.slide, to.line);
    return true;
  }
  selectLine(line: number): void {
    const { doc, tr } = this.view.state;
    doc.descendants((node, pos) => {
      if (isItem(node) && node.attrs.id === line) this.view.dispatch(tr.setSelection(node.isLeaf ? NodeSelection.create(doc, pos) : TextSelection.create(doc, pos + 1, pos + 1 + node.content.size)));
      return node.type === schema.nodes.slide;
    });
    this.view.focus();
  }
  /** All that it says, to copy it. */
  selectSlide(id: number): void {
    const { doc, tr } = this.view.state;
    doc.forEach((node, pos) => {
      if (node.attrs.id === id) this.view.dispatch(tr.setSelection(TextSelection.create(doc, pos + 2, pos + node.nodeSize - 2)));
    });
    this.view.focus();
  }

  // ---------------------------------------------------------------- words by their place

  /** What is selected, or where the caret is. */
  spot(): [number, number] {
    const { from, to } = this.view.state.selection;
    return [from, to];
  }
  /** Where some letters of a text of the engine are here. Null when the script does not say them. */
  spotOf({ slide, text, from, to }: Spot): [number, number] | null {
    const { doc } = this.view.state;
    let found: [number, number] | null = null;
    doc.forEach((node, pos) => {
      if (node.attrs.id !== slide || text.role === "other") return;
      node.forEach((child, offset) => {
        if (text.role === "line" ? child.type !== schema.nodes.line || child.attrs.id !== text.line : child.type.name !== (text.role === "notes" ? "note" : "title")) return;
        const start = pos + 2 + offset + text.at;
        if (text.at + to <= child.content.size && doc.textBetween(start + from, start + to, "", "\v") === text.text.slice(from, to)) found = [start + from, start + to];
      });
    });
    return found;
  }
  selectSpot(spot: Spot): boolean {
    const found = this.spotOf(spot);
    if (found) this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, ...found)).scrollIntoView());
    return found !== null;
  }
  rangeOf(spot: Spot): Range | null {
    const found = this.spotOf(spot);
    if (!found || !this.element.isConnected) return null;
    const [start, end] = [this.view.domAtPos(found[0], 1), this.view.domAtPos(found[1], -1)];
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  }
  /** A few words selected inside one text. */
  taken(): string {
    const { selection, doc } = this.view.state;
    if (selection.empty || !(selection instanceof TextSelection) || isWide(this.view.state)) return "";
    const text = doc.textBetween(selection.from, selection.to, "", "\v");
    return text.length <= 200 && !text.includes("\v") ? text : "";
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

  /** Writes over the title of a slide and some of its lines, one after another. False when they are not there. */
  writeOver(slide: number, title: boolean, lines: readonly number[], text: string): boolean {
    const { state } = this.view;
    let [from, to] = [Infinity, 0];
    state.doc.forEach((node, pos) => {
      if (node.attrs.id === slide) node.forEach((child, offset) => {
        if (child.type.name === "title" ? !title : child.type !== schema.nodes.line || !lines.includes(child.attrs.id as number)) return;
        from = Math.min(from, pos + 2 + offset);
        to = pos + offset + child.nodeSize;
      });
    });
    if (from > to) return false;
    this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    this.view.dispatch(typed(this.view.state, text));
    return true;
  }

  /** Where the selection is, by the numbers of slides and lines, so it survives a change of the text. */
  caret(state = this.view.state): string {
    const place = (pos: number) => {
      const $pos = state.doc.resolve(pos);
      const { node, index } = slideAt($pos);
      if ($pos.depth === 1 && $pos.nodeAfter?.type === schema.nodes.picture) return [node.attrs.id, $pos.nodeAfter.attrs.id, 0, index];
      const block = $pos.depth > 1 ? $pos.parent : node.firstChild!;
      return [node.attrs.id, block.type.name === "line" ? block.attrs.id : block.type.name, $pos.depth > 1 ? $pos.parentOffset : 0, index];
    };
    // The other end of a picture is already the next line.
    return JSON.stringify([place(state.selection.anchor), place(pictureIn(state) ? state.selection.anchor : state.selection.head)]);
  }

  private place([slide, block, offset]: [number, number | string, number, number], doc = this.view.state.doc): number | null {
    let found: number | null = null;
    doc.forEach((node, pos) => {
      if (node.attrs.id !== slide) return;
      let end = 1;
      node.forEach((child, at) => {
        const own = isItem(child) ? child.attrs.id === block : child.type.name === block;
        if (own) found = pos + 1 + at + (child.isLeaf ? 0 : 1 + Math.min(offset, child.content.size));
        if (child.type.name !== "note") end = at + child.nodeSize;
      });
      // The line went away: the end of its slide.
      found ??= pos + end;
      // Or it went to another one.
      if (typeof block !== "number" || node.children.some((child) => isItem(child) && child.attrs.id === block)) return;
      doc.descendants((child, at) => {
        if (isItem(child) && child.attrs.id === block) found = at + (child.isLeaf ? 0 : 1 + Math.min(offset, child.content.size));
        return child.type === schema.nodes.slide;
      });
    });
    return found;
  }

  /** Brings the text to what the engine has. Slides that say the same are not touched. */
  take(order: readonly number[], slides: readonly SlideInfo[], caret: string | null, keep: (id: number) => boolean): void {
    const { state } = this.view;
    const news = new Map(slides.map((slide) => [slide.id, slide]));
    const have = new Map<number, Node>(state.doc.children.map((node) => [node.attrs.id as number, node]));
    const before = caret ?? this.caret();
    const spare = lineAt(before);
    const next = order.map((id) => {
      const old = have.get(id);
      const info = news.get(id);
      if (!info || (old && keep(id))) return old ?? slideNode(info ?? { id, title: [], lines: [], notes: "" });
      const fresh = slideNode(info);
      if (old && slideNode(written(old)).eq(fresh)) return old;
      // The line of the caret has nothing left, and one goes on writing there.
      return spare?.slide === id && !info.lines.length ? fresh.copy(Fragment.from([fresh.firstChild!, lineNode([], "none", 0, spare.line), fresh.lastChild!])) : fresh;
    });
    const same = next.length === state.doc.childCount && next.every((node, index) => node === state.doc.child(index));
    if (same && !caret) return void this.redraw();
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
      const [from, to] = [doc.resolve(at[0] ?? at[1] ?? fallback), doc.resolve(at[1] ?? at[0] ?? fallback)];
      const selection = from.pos === to.pos && !from.parent.inlineContent ? Selection.near(from, from.nodeAfter?.type === schema.nodes.picture ? 1 : -1) : TextSelection.between(from, to);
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
    this.held?.abort("again");
    this.view.destroy();
    this.element.remove();
  }
}
const squeeze = (text: string) => text.replace(/[\s\u200b]+/g, "");
/** The line where the caret was, from what `caret` wrote. */
function lineAt(caret: string): { slide: number; line: number } | null {
  try {
    const [[slide, line]] = JSON.parse(caret) as [[number, number | string]];
    return typeof line === "number" ? { slide, line } : null;
  } catch {
    return null;
  }
}

function textOf(slice: Slice): string {
  const { content } = slice;
  if (content.firstChild?.type !== schema.nodes.slide) return content.textBetween(0, content.size, "\n", "\n");
  return toText(content.content.map((node) => {
    const head = node.firstChild;
    const notes = node.lastChild?.type === schema.nodes.note ? node.lastChild.textContent : "";
    return {
      title: head?.type === schema.nodes.title ? runsOf(head) : [], notes,
      lines: itemsIn(node).filter((child) => child.type === schema.nodes.line).map((child) => ({ runs: runsOf(child), list: child.attrs.list, level: child.attrs.level })),
    };
  }));
}
