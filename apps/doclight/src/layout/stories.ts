/** Headers, footers and notes: rendered from their JSON, measured once per width, cloned per page. */
import { DOMSerializer, Node as PmNode, type Schema } from "@tiptap/pm/model";
import { DRAWN, picturesIn } from "@/editor/core/views/drawing";
import type { NodeJson, ParagraphProps } from "@/model/document";
import { groupLines } from "./measure";
import type { NoteInfo } from "./notes";
import { formatPageNumber, type PageGeometry } from "./geometry";
import { isPicture } from "./decorations";
import { markFrame, markObject, placeStoryObjects, type StoryPlace } from "./story-objects";
import { layoutTabs, markTabs, pairParagraphs } from "./story-tabs";

export interface StoryContext {
  kind: "header" | "footer" | "footnote" | "endnote";
  id: string;
  /** Number or symbol of a note. */
  label?: string;
  /** The mark was chosen for this note. */
  custom?: boolean;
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
  place: StoryPlace | null;
}

export interface ObjectSource {
  draw(node: PmNode): HTMLElement | null;
  /** An image arrived: copies already drawn lack it. */
  loaded(): void;
}

export interface PageValues {
  page: string;
  pages: string;
  /** What only drawings show, as numbers. */
  numbers?: Record<"PAGE" | "NUMPAGES" | "SECTION" | "SECTIONPAGES", number>;
}

const FORMATS: Record<string, string> = {
  roman: "lowerRoman", ROMAN: "upperRoman", alphabetic: "lowerLetter", ALPHABETIC: "upperLetter", arabic: "decimal", arabicdash: "numberInDash",
};
/** The value of a field from its instruction, such as `PAGE \* roman`. Null for one that is not of pages. */
function fieldText(instruction: string, { page, numbers }: PageValues): string | null {
  const name = /^\s*(\w+)/.exec(instruction)?.[1].toUpperCase();
  const value = numbers?.[name as keyof typeof numbers];
  if (value === undefined) return null;
  const formats = [...instruction.matchAll(/\\\*\s*(\w+)/g)].map(([, format]) => FORMATS[format] ?? FORMATS[format.toLowerCase()]);
  const format = formats.find(Boolean);
  return format || name !== "PAGE" ? formatPageNumber(value, format) : page;
}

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
  for (const { shadowRoot } of [root, ...root.querySelectorAll(`.${DRAWN}`)]) {
    for (const field of shadowRoot?.querySelectorAll<HTMLElement>("[data-field]") ?? []) {
      const text = fieldText(field.dataset.field!, values);
      if (text !== null) field.textContent = text;
    }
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
    private readonly objects?: ObjectSource,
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
      if (node) element.append(this.serializer(!isNote(context)).serializeFragment(node.content));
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
        // A note with a mark of its own has it as text.
        else if (!context.custom || !first.textContent?.trimStart().startsWith(context.label ?? "")) first.prepend(label);
      } else if (context.label) {
        first?.querySelectorAll(".dl-note-ref").forEach((ref) => ref.setAttribute("data-mark", context.label!));
      }
    }
    if (node) {
      const paragraphs = pairParagraphs(element, node);
      markTabs(paragraphs, this.paragraphs.props, this.paragraphs.defaultStop());
      for (const [child, el] of paragraphs) {
        if (isPicture(child)) el.classList.add("dl-picture");
        if (!isNote(context) && el.parentElement === element) markFrame(el, child);
      }
    }
    return element;
  }

  /** The schema's own, except for the objects, which only the editor's views know how to draw. */
  private serializer(floating: boolean): DOMSerializer {
    const base = DOMSerializer.fromSchema(this.schema);
    const nodes = { ...base.nodes };
    for (const name of ["image", "shape", "rawInline"]) {
      const own = base.nodes[name];
      if (!own) continue;
      nodes[name] = (node) => {
        const drawn = this.objects?.draw(node);
        const element = drawn ?? (DOMSerializer.renderSpec(document, own(node)).dom as HTMLElement);
        for (const image of picturesIn(element)) {
          // Off the page, a lazy image never arrives.
          image.loading = "eager";
          image.addEventListener("load", () => this.objects?.loaded(), { once: true });
        }
        if (name === "rawInline") element.addEventListener("load", () => this.objects?.loaded(), { once: true });
        if (floating) markObject(element, node);
        return element;
      };
    }
    return new DOMSerializer(nodes, base.marks);
  }

  /** `geometry` is for headers and footers, whose objects are placed on the page. */
  get(doc: NodeJson, context: StoryContext, width: number, geometry?: PageGeometry): Entry {
    const { kind } = context;
    const place = geometry && (kind === "header" || kind === "footer") ? { kind, geometry } : null;
    const paper = place && [geometry!.width, geometry!.height, geometry!.left, geometry!.top, geometry!.bottom, geometry!.headerTop, geometry!.footerBottom].join();
    const key = `${kind}|${context.id}|${width}|${paper ?? ""}`;
    const known = this.entries.get(key);
    if (known && known.doc === doc && known.label === context.label) return known;
    const element = this.draw(doc, context);
    element.style.width = `${width}px`;
    if (!isNote(context)) fillFields(element, { page: "1", pages: "1" });
    const host = this.host();
    host.append(element);
    this.settle(element, place);
    const height = element.getBoundingClientRect().height / this.scale();
    const entry: Entry = { doc, width, label: context.label, element, height, lines: null, place };
    if (isNote(context)) entry.lines = this.lines(element, height);
    element.remove();
    this.entries.set(key, entry);
    return entry;
  }

  /** A copy for one page. */
  copy({ element, place }: Entry, values: PageValues): HTMLElement {
    const copy = element.cloneNode(true) as HTMLElement;
    fillFields(copy, values);
    if (copy.querySelector("p[data-tabs] .dl-field,.dl-story-frame .dl-field")) {
      this.host().append(copy);
      this.settle(copy, place);
      copy.remove();
    }
    return copy;
  }

  private settle(element: HTMLElement, place: StoryPlace | null): void {
    layoutTabs(element);
    if (!place || !element.querySelector("[data-float]")) return;
    placeStoryObjects(element, place);
    if (element.querySelector(".dl-exclusion")) layoutTabs(element);
  }

  note(kind: "footnote" | "endnote", doc: NodeJson, id: string, label: string, custom: boolean, width: number): NoteInfo {
    return { lines: this.get(doc, { kind, id, label, custom }, width).lines ?? [] };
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
