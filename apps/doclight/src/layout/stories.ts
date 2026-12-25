/** Headers, footers and notes: rendered from their JSON, measured once per width, cloned per page. */
import { DOMSerializer, Node as PmNode, type Schema } from "@tiptap/pm/model";
import type { NodeJson, ParagraphProps } from "@/model/document";
import { groupLines } from "./measure";
import type { NoteInfo } from "./notes";
import { layoutTabs, markTabs } from "./story-tabs";

export interface StoryContext {
  kind: "header" | "footer" | "footnote" | "endnote";
  id: string;
  /** Number or symbol of a note. */
  label?: string;
}
/** Draws a story. The default serializes the document with the editor's schema. */
export type StoryRenderer = (doc: NodeJson, context: StoryContext) => HTMLElement;

interface Entry {
  doc: NodeJson;
  width: number;
  label?: string;
  element: HTMLElement;
  height: number;
  lines: number[] | null;
}

export interface PageValues { page: string; pages: string }

export function fillFields(root: HTMLElement, values: PageValues): void {
  for (const field of root.querySelectorAll<HTMLElement>(".dl-field[data-kind=page],.dl-field[data-kind=numPages]")) {
    const text = field.dataset.kind === "page" ? values.page : values.pages;
    // Keep the element that carries the formatting of the result.
    let target: HTMLElement = field;
    while (target.firstElementChild instanceof HTMLElement) target = target.firstElementChild;
    if (target === field || field.textContent) field.querySelectorAll("*").forEach((el) => {
      if (el !== target && !el.contains(target)) el.remove();
    });
    target.textContent = text;
  }
}

const isNote = ({ kind }: StoryContext) => kind === "footnote" || kind === "endnote";

export class Stories {
  private readonly entries = new Map<string, Entry>();
  private separator: number | null = null;

  constructor(
    private readonly schema: Schema,
    private readonly host: () => HTMLElement,
    private readonly rootClass: () => string,
    private readonly scale: () => number,
    private readonly render: StoryRenderer | undefined,
    private readonly paragraphs: { props(node: PmNode): ParagraphProps; defaultStop(): number },
  ) {}

  clear(): void {
    this.entries.clear();
    this.separator = null;
  }

  private draw(doc: NodeJson, context: StoryContext): HTMLElement {
    const element = document.createElement("div");
    element.className = `${this.rootClass()} dl-story`;
    let node: PmNode | null = null;
    try {
      node = PmNode.fromJSON(this.schema, doc);
    } catch {
      // A story this version cannot read is left out.
    }
    if (this.render) element.append(this.render(doc, context));
    else {
      if (node) element.append(DOMSerializer.fromSchema(this.schema).serializeFragment(node.content));
      for (const paragraph of element.querySelectorAll("p:empty")) paragraph.append(document.createElement("br"));
      const first = element.querySelector("p");
      if (isNote(context) && first && !first.querySelector(".dl-note-ref")) {
        const label = document.createElement("sup");
        label.className = "dl-note-num";
        label.textContent = context.label ?? "";
        // The file has its own mark for the number, in a run that would make the line taller.
        let mark: Element | null = first.querySelector("[title=noteNumber]");
        while (mark && mark.parentElement !== first) mark = mark.parentElement;
        if (mark) mark.replaceWith(label);
        else first.prepend(label);
      } else if (context.label) {
        first?.querySelectorAll(".dl-note-ref").forEach((ref) => ref.setAttribute("data-mark", context.label!));
      }
    }
    if (node) markTabs(element, node, this.paragraphs.props, this.paragraphs.defaultStop());
    return element;
  }

  get(doc: NodeJson, context: StoryContext, width: number): Entry {
    const key = `${context.kind}|${context.id}|${width}`;
    const known = this.entries.get(key);
    if (known && known.doc === doc && known.label === context.label) return known;
    const element = this.draw(doc, context);
    element.style.width = `${width}px`;
    if (!isNote(context)) fillFields(element, { page: "1", pages: "1" });
    const host = this.host();
    host.append(element);
    layoutTabs(element);
    const height = element.getBoundingClientRect().height / this.scale();
    const entry: Entry = { doc, width, label: context.label, element, height, lines: null };
    if (isNote(context)) entry.lines = this.lines(element, height);
    element.remove();
    this.entries.set(key, entry);
    return entry;
  }

  /** A copy for one page. */
  copy({ element }: Entry, values: PageValues): HTMLElement {
    const copy = element.cloneNode(true) as HTMLElement;
    fillFields(copy, values);
    if (copy.querySelector("p[data-tabs] .dl-field")) {
      this.host().append(copy);
      layoutTabs(copy);
      copy.remove();
    }
    return copy;
  }

  note(kind: "footnote" | "endnote", doc: NodeJson, id: string, label: string, width: number): NoteInfo {
    return { lines: this.get(doc, { kind, id, label }, width).lines ?? [] };
  }

  private lines(element: HTMLElement, height: number): number[] {
    const scale = this.scale();
    const { top } = element.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects: { top: number; bottom: number }[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
      node instanceof Element && node.firstChild ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT);
    while (walker.nextNode()) {
      if (walker.currentNode.parentElement?.closest(".dl-note-num")) continue;
      range.selectNode(walker.currentNode);
      for (const rect of range.getClientRects()) {
        rects.push({ top: (rect.top - top) / scale, bottom: (rect.bottom - top) / scale });
      }
    }
    const lines = groupLines(rects);
    return lines.map((line, index) =>
      Math.round((index === lines.length - 1 ? height : (line.bottom + lines[index + 1].top) / 2) * 64) / 64);
  }

  /** One line of plain body text, which is what Word leaves for the rule above the notes. */
  noteSeparator(): number {
    if (this.separator !== null) return this.separator;
    const element = document.createElement("div");
    element.className = `${this.rootClass()} dl-story`;
    element.innerHTML = '<p class="s-default" style="--dl-lm:1;--dl-lf:0pt;--dl-sb:0pt;--dl-sa:0pt">x</p>';
    this.host().append(element);
    this.separator = Math.round((element.getBoundingClientRect().height / this.scale()) * 64) / 64 || 18;
    element.remove();
    return this.separator;
  }
}
