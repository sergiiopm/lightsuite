/** Deterministic documents for the layout tests and benchmarks. */
import type { DocumentParts, NodeJson, ParagraphProps, Section } from "@/model/document";
import { createParts } from "@/editor/core/styles/defaults";

export type Attrs = Partial<ParagraphProps> & { styleId?: string; sectionId?: string };

const WORDS = ("the parties agree that every obligation described in this document remains enforceable under applicable law " +
  "while reasonable efforts are made to deliver the agreed services on time and within budget unless otherwise stated " +
  "report analysis revenue quarter growth customers operations infrastructure maintenance responsibility confidentiality " +
  "año gestión información desarrollo según también corazón").split(" ");

export function random(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}
export function words(count: number, rnd: () => number): string {
  return Array.from({ length: count }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(" ");
}

export const text = (value: string, ...marks: string[]): NodeJson => ({
  type: "text", text: value, ...(marks.length && { marks: marks.map((type) => ({ type, attrs: { on: true } })) }),
});
export const p = (content: string | NodeJson[], attrs: Attrs = {}): NodeJson => ({
  type: "paragraph", attrs, content: typeof content === "string" ? (content ? [text(content)] : []) : content,
});
export const doc = (...content: NodeJson[]): NodeJson => ({ type: "doc", content });
export const lines = (count: number, prefix = "Line", attrs: Attrs = {}): NodeJson[] =>
  Array.from({ length: count }, (_, index) => p(`${prefix} ${index + 1}`, attrs));

export interface RowOptions { header?: boolean; cantSplit?: boolean; height?: { value: number; rule: string } }
export const cell = (content: string | NodeJson[], attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "tableCell", attrs, content: typeof content === "string" ? [p(content)] : content,
});
export const row = (cells: (string | NodeJson)[], options: RowOptions = {}): NodeJson => ({
  type: "tableRow", attrs: { ...options }, content: cells.map((item) => (typeof item === "string" ? cell(item) : item)),
});
export const table = (rows: NodeJson[], columns: number, attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "table",
  attrs: { styleId: "TableGrid", grid: Array.from({ length: columns }, () => Math.floor(8504 / columns)), layout: "fixed", ...attrs },
  content: rows,
});
export const footnote = (id: string): NodeJson => ({ type: "footnoteRef", attrs: { noteId: id } });

/** Single spacing and no space between paragraphs: line arithmetic is then exact. */
export function plainParts(overrides: Partial<DocumentParts> = {}): DocumentParts {
  const parts = createParts(overrides);
  parts.styles = {
    ...parts.styles,
    defaults: { ...parts.styles.defaults, paragraph: { spaceAfter: 0, line: { value: 240, rule: "auto" } } },
  };
  return parts;
}

export function section(id: string, overrides: Partial<Section> = {}): Section {
  return { ...createParts().sections.final, id, ...overrides };
}

/** A report: headings, body text with formatting, lists, tables, notes, some page breaks. */
export function report(pages: number, options: { notes?: boolean; tables?: boolean } = {}): { doc: NodeJson; parts: DocumentParts } {
  const rnd = random(11);
  const content: NodeJson[] = [];
  const footnotes: Record<string, NodeJson> = {};
  // About thirteen blocks fill a page.
  const target = pages * 13;
  let heading = 0;
  while (content.length < target) {
    if (content.length % 24 === 0) {
      heading += 1;
      content.push(p(`${heading}. ${words(5, rnd)}`, { styleId: heading % 3 === 1 ? "Heading1" : "Heading2" }));
    } else if (options.tables !== false && content.length % 70 === 40) {
      content.push(table([
        row(["Concept", "Detail", "Amount"], { header: true }),
        ...Array.from({ length: 6 + Math.floor(rnd() * 10) }, () => row([words(3, rnd), words(4 + Math.floor(rnd() * 14), rnd), String(Math.floor(rnd() * 9000))])),
      ], 3));
    } else if (content.length % 17 === 3) {
      for (let item = 0; item < 4; item += 1) content.push(p(words(6 + Math.floor(rnd() * 12), rnd), { styleId: "ListParagraph" }));
    } else {
      const inline: NodeJson[] = [
        text(`${words(10 + Math.floor(rnd() * 30), rnd)} `), text(words(3, rnd), "bold"),
        text(` ${words(8 + Math.floor(rnd() * 26), rnd)} `), text(words(2, rnd), "italic"), text(` ${words(5, rnd)}.`),
      ];
      if (options.notes !== false && rnd() < 0.05) {
        const id = String(Object.keys(footnotes).length + 1);
        footnotes[id] = doc(p(words(8 + Math.floor(rnd() * 30), rnd), { styleId: "FootnoteText" }));
        inline.push(footnote(id));
      }
      content.push(p(inline, { align: rnd() < 0.5 ? "justify" : "left" }));
    }
  }
  const field = (kind: string): NodeJson => ({ type: "field", attrs: { kind, instr: kind }, content: [text("1")] });
  const parts = createParts({
    footnotes,
    stories: {
      h: { kind: "header", doc: doc(p("Annual report")) },
      f: { kind: "footer", doc: doc(p([text("Page "), field("page"), text(" of "), field("numPages")], { align: "center" })) },
    },
  });
  parts.sections.final = { ...parts.sections.final, headers: { default: "h" }, footers: { default: "f" } };
  return { doc: doc(...content), parts };
}
