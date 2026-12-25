import type { DocumentParts, NodeJson } from "@/model/document";
import { createParts } from "../styles/defaults";
import type { Converted } from "./builder";
import { DocumentReader, inlineText } from "./lists";

/** One paragraph per line, so a text file saves back exactly as it was. */
export function textToBlocks(text: string): NodeJson[] {
  return text.replace(/\r\n?/g, "\n").split("\n").map((line) => {
    const content: NodeJson[] = [];
    line.split("\t").forEach((piece, index) => {
      if (index) content.push({ type: "tab" });
      if (piece) content.push({ type: "text", text: piece });
    });
    return { type: "paragraph", content };
  });
}

export function textToDocument(text: string, parts: DocumentParts = createParts()): Converted {
  return { content: textToBlocks(text), parts, patches: [] };
}

/** Plain text with list labels; table cells are separated by tabs. */
export function blocksToText(content: NodeJson[], parts: DocumentParts): string {
  const reader = new DocumentReader(parts);
  const lines: string[] = [];
  const visit = (nodes: NodeJson[]) => {
    for (const node of nodes) {
      if (node.type === "paragraph") {
        const { list } = reader.paragraph(node);
        const label = list ? `${"\t".repeat(list.level)}${list.label}${list.label ? "\t" : ""}` : "";
        lines.push(label + inlineText(node.content));
      } else if (node.type === "table") {
        for (const row of node.content ?? []) {
          lines.push((row.content ?? []).map((cell) => blocksToText(cell.content ?? [], parts).replace(/\s*\n\s*/g, " ")).join("\t"));
        }
      } else if (node.content) visit(node.content);
      else if (node.attrs?.text) lines.push(String(node.attrs.text));
    }
  };
  visit(content);
  return lines.join("\n");
}
