import { createListLevels, createParts } from "@/editor/core";
import type { DocumentParts, NodeJson } from "@/model/document";

const WORDS = ("the report covers revenue costs people risks and plans for every region with enough detail to decide " +
  "what each team should do before the next quarter begins and how the results will be measured").split(" ");

/** About `pages` pages of what long documents have: headings, prose, numbered lists, tables, notes and marks. */
export function longDocument(pages: number): { body: NodeJson; parts: DocumentParts } {
  const parts = createParts();
  parts.numbering.lists["1"] = { abstractId: "1", levels: createListLevels("decimal") };
  parts.numbering.lists["2"] = { abstractId: "2", levels: createListLevels("bullet") };
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const words = (n: number) => Array.from({ length: n }, () => WORDS[next(WORDS.length)]).join(" ");
  const p = (content: NodeJson[], attrs = {}): NodeJson => ({ type: "paragraph", attrs, content });
  const text = (value: string, ...marks: string[]): NodeJson =>
    ({ type: "text", text: value, ...(marks.length && { marks: marks.map((type) => ({ type, attrs: { on: true } })) }) });
  const content: NodeJson[] = [];
  for (let page = 0; page < pages; page += 1) {
    content.push(p([text(`Section ${page + 1} ${words(4)}`)], { styleId: page % 5 ? "Heading2" : "Heading1" }));
    for (let i = 0; i < 4; i += 1) {
      content.push(p([text(`${words(20)} `), text(words(3), "bold"), text(` ${words(25)} `), text(words(4), "italic"), text(` ${words(15)}.`)]));
    }
    for (let i = 0; i < 6; i += 1) {
      content.push(p([text(words(9))], { numbering: { numId: page % 2 ? "2" : "1", level: i % 3 }, styleId: "ListParagraph" }));
    }
    if (page % 3 === 0) {
      content.push({
        type: "table",
        attrs: { styleId: "TableGrid" },
        content: Array.from({ length: 6 }, () => ({
          type: "tableRow",
          content: Array.from({ length: 4 }, () => ({ type: "tableCell", content: [p([text(words(3))])] })),
        })),
      });
    }
  }
  content.push(p([text("End of the document")]));
  return { body: { type: "doc", content }, parts };
}
