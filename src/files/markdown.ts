import { marked } from "marked";
import TurndownService from "turndown";
import { decodeTextBytes, encodeTextBytes } from "@/files/html";

const turndown = new TurndownService({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
});

turndown.addRule("underline", {
  filter: ["u"],
  replacement(content) {
    return `<u>${content}</u>`;
  },
});

// The editor wraps every list item in a <p>; without this rule tight lists are saved as loose ones.
turndown.addRule("listItem", {
  filter: "li",
  replacement(content, node, options) {
    const parent = node.parentNode as HTMLElement | null;
    let prefix = `${options.bulletListMarker} `;
    if (parent?.nodeName === "OL") {
      const start = Number(parent.getAttribute("start") ?? 1);
      prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
    }
    const body = content
      .replace(/^\n+/, "")
      .replace(/\n+$/, "")
      .replace(/\n(?=.)/g, `\n${" ".repeat(prefix.length)}`);
    return `${prefix}${body}${node.nextSibling ? "\n" : ""}`;
  },
});

const COMPLEX_CELL_CONTENT = "ul, ol, pre, blockquote, table, h1, h2, h3, h4, h5, h6";

function cellToMarkdown(cell: HTMLTableCellElement): string {
  return turndown
    .turndown(cell.innerHTML)
    .replace(/\n+/g, "<br>")
    .replaceAll("|", "\\|")
    .trim();
}

/** Tables that GFM cannot express (merged cells, lists, nested tables) are kept as HTML. */
function tableToHtml(table: HTMLTableElement): string {
  const clone = table.cloneNode(true) as HTMLTableElement;
  clone.querySelectorAll("colgroup").forEach((element) => element.remove());
  clone.querySelectorAll("[style]").forEach((element) => element.removeAttribute("style"));
  clone.removeAttribute("style");
  clone.querySelectorAll('[colspan="1"]').forEach((element) => element.removeAttribute("colspan"));
  clone.querySelectorAll('[rowspan="1"]').forEach((element) => element.removeAttribute("rowspan"));
  return `\n\n${clone.outerHTML}\n\n`;
}

turndown.addRule("table", {
  filter: "table",
  replacement(_content, node) {
    const table = node as HTMLTableElement;
    const rows = Array.from(table.rows);
    if (rows.length === 0) return "";

    const cells = rows.flatMap((row) => Array.from(row.cells));
    const isComplex = cells.some(
      (cell) => cell.colSpan > 1 || cell.rowSpan > 1 || cell.querySelector(COMPLEX_CELL_CONTENT),
    );
    if (isComplex) return tableToHtml(table);

    const width = Math.max(...rows.map((row) => row.cells.length));
    const lines = rows.map((row) => {
      const values = Array.from(row.cells).map(cellToMarkdown);
      while (values.length < width) values.push("");
      return `| ${values.join(" | ")} |`;
    });
    lines.splice(1, 0, `|${" --- |".repeat(width)}`);
    return `\n\n${lines.join("\n")}\n\n`;
  },
});

marked.setOptions({
  gfm: true,
  breaks: false,
});

export function markdownToHtml(markdown: string): string {
  const html = marked.parse(markdown, { async: false });
  return typeof html === "string" && html.trim() ? html : "<p></p>";
}

export function htmlToMarkdown(html: string): string {
  return turndown.turndown(html).trim();
}

export function bytesToHtmlFromMarkdown(bytes: Uint8Array): string {
  return markdownToHtml(decodeTextBytes(bytes));
}

export function htmlToMarkdownBytes(html: string): Uint8Array {
  return encodeTextBytes(htmlToMarkdown(html));
}
