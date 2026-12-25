/** Clean HTML: semantic tags, and inline styles only for formatting that has no tag. */
import type { DocumentParts, NodeJson } from "@/model/document";
import { colorCss } from "../styles/colors";
import { highlightCss } from "../styles/declarations";
import { SOURCE_MEDIA } from "./builder";
import { DocumentReader, inlineText, isDeleted } from "./lists";
import { ommlToMathml } from "../views/omml";
import { twipsCss } from "../units";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const quote = (text: string) => escape(text).replace(/"/g, "&quot;");

export interface HtmlExportOptions {
  /** Address or data URL for an image. Images without one are replaced by their description. */
  mediaUrl?: (mediaId: string) => string | null;
}

class HtmlExporter {
  private readonly reader: DocumentReader;
  private readonly notes: { id: string; kind: "footnotes" | "endnotes" }[] = [];

  constructor(private readonly parts: DocumentParts, private readonly options: HtmlExportOptions) {
    this.reader = new DocumentReader(parts);
  }

  document(nodes: NodeJson[]): string {
    let html = this.blocks(nodes);
    if (this.notes.length) {
      const items = this.notes.map(({ id, kind }) => `<li>${this.blocks(this.parts[kind][id]?.content ?? []).replace(/^<p[^>]*>([\s\S]*)<\/p>$/, "$1")}</li>`);
      html += `<hr><ol>${items.join("")}</ol>`;
    }
    return html;
  }

  blocks(nodes: NodeJson[]): string {
    let html = "";
    /** Open lists, outermost first. The last item of each is still open. */
    const open: { tag: "ul" | "ol"; numId: string }[] = [];
    const closeTo = (depth: number) => {
      while (open.length > depth) html += `</li></${open.pop()!.tag}>`;
    };
    for (const node of nodes) {
      if (node.type !== "paragraph") {
        closeTo(0);
        html += this.block(node);
        continue;
      }
      const read = this.reader.paragraph(node);
      const inner = this.inline(node.content) || "<br>";
      const align = read.props.align && read.props.align !== "left" ? ` style="text-align:${read.props.align}"` : "";
      if (read.list && read.heading === null) {
        const { level, bullet, numId, value } = read.list;
        const tag = bullet ? "ul" : "ol";
        closeTo(level + 1);
        const same = open[level];
        if (same && (same.tag !== tag || same.numId !== numId)) closeTo(level);
        if (open.length === level + 1) html += "</li>";
        while (open.length <= level) {
          const isFirst = open.length === level;
          html += `<${isFirst ? tag : "ul"}${isFirst && !bullet && value > 1 ? ` start="${value}"` : ""}>`;
          open.push({ tag: isFirst ? tag : "ul", numId });
          if (!isFirst) html += "<li>";
        }
        html += `<li${align}>${inner}`;
        continue;
      }
      closeTo(0);
      if (read.heading !== null) {
        const tag = `h${Math.min(6, read.heading + 1)}`;
        html += `<${tag}${align}>${read.list?.label ? `${escape(read.list.label)} ` : ""}${inner}</${tag}>`;
      } else if (read.styleName === "code") html += `<pre><code>${escape(inlineText(node.content))}</code></pre>`;
      else if (read.styleName === "quote") html += `<blockquote><p${align}>${inner}</p></blockquote>`;
      else if (!node.content?.length && read.props.borders?.bottom) html += "<hr>";
      else html += `<p${align}>${inner}</p>`;
    }
    closeTo(0);
    return html;
  }

  private block(node: NodeJson): string {
    if (node.type === "table") return this.table(node);
    if (node.type === "sdtBlock") return this.blocks(node.content ?? []);
    const text = String(node.attrs?.text ?? "");
    return text ? `<p>${escape(text)}</p>` : "";
  }

  private table(node: NodeJson): string {
    const rows = (node.content ?? []).map((row) => {
      const tag = row.attrs?.header ? "th" : "td";
      const cells = (row.content ?? []).map((cell) => {
        const { colspan = 1, rowspan = 1, shading } = (cell.attrs ?? {}) as { colspan?: number; rowspan?: number; shading?: string };
        const only = cell.content?.length === 1 && cell.content[0].type === "paragraph" ? cell.content[0] : null;
        const read = only && this.reader.paragraph(only);
        const isPlain = read && !read.list && read.heading === null;
        const align = isPlain && read.props.align && read.props.align !== "left" ? `text-align:${read.props.align};` : "";
        const style = `border:1px solid #999;padding:2pt 5pt;vertical-align:top;${align}${shading ? `background-color:${colorCss(shading, "transparent")};` : ""}`;
        return `<${tag}${colspan > 1 ? ` colspan="${colspan}"` : ""}${rowspan > 1 ? ` rowspan="${rowspan}"` : ""} style="${style}">${isPlain ? this.inline(only!.content) : this.blocks(cell.content ?? [])}</${tag}>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    });
    return `<table style="border-collapse:collapse">${rows.join("")}</table>`;
  }

  inline(nodes: NodeJson[] | undefined): string {
    return (nodes ?? []).map((node) => {
      if (isDeleted(node)) return "";
      const content = this.leaf(node);
      return content && this.marked(content, node);
    }).join("");
  }

  private leaf(node: NodeJson): string {
    const attrs = node.attrs ?? {};
    switch (node.type) {
      case "text": return escape(node.text ?? "").replace(/ {2,}/g, (spaces) => ` ${"&nbsp;".repeat(spaces.length - 1)}`);
      case "tab": return '<span style="white-space:pre">\t</span>';
      case "hardBreak": return "<br>";
      case "noBreakHyphen": return "\u2011";
      case "field": return this.inline(node.content);
      case "rawInline": return escape(String(attrs.text ?? ""));
      case "math": return ommlToMathml(String(attrs.omml), Boolean(attrs.display));
      case "shape": return attrs.textDoc ? escape(((attrs.textDoc as NodeJson).content ?? []).map((block) => inlineText(block.content)).join(" ")) : "";
      case "footnoteRef":
      case "endnoteRef":
        this.notes.push({ id: String(attrs.noteId), kind: node.type === "footnoteRef" ? "footnotes" : "endnotes" });
        return `<sup>${this.notes.length}</sup>`;
      case "image": {
        const id = String(attrs.mediaId ?? "");
        const url = this.options.mediaUrl?.(id) ?? (id.startsWith(SOURCE_MEDIA) ? id.slice(SOURCE_MEDIA.length) : null);
        const alt = quote(String(attrs.alt ?? ""));
        if (!url) return alt;
        return `<img src="${quote(url)}" alt="${alt}" width="${Math.round(Number(attrs.width) / 9525)}" height="${Math.round(Number(attrs.height) / 9525)}">`;
      }
      default: return "";
    }
  }

  private marked(content: string, node: NodeJson): string {
    let html = content;
    let style = "";
    const wrap = (tag: string) => {
      html = `<${tag}>${html}</${tag}>`;
    };
    for (const { type, attrs = {} } of node.marks ?? []) {
      const { value } = attrs as { value?: unknown };
      if (type === "bold") attrs.on ? wrap("strong") : (style += "font-weight:normal;");
      else if (type === "italic") attrs.on ? wrap("em") : (style += "font-style:normal;");
      else if (type === "underline" && attrs.style !== "none") wrap("u");
      else if ((type === "strike" || type === "doubleStrike") && attrs.on) wrap("s");
      else if (type === "vertAlign" && node.type !== "footnoteRef" && node.type !== "endnoteRef") wrap(value === "superscript" ? "sup" : "sub");
      else if (type === "caps" && attrs.on) style += "text-transform:uppercase;";
      else if (type === "smallCaps" && attrs.on) style += "font-variant:small-caps;";
      else if (type === "color") style += value === "auto" ? "" : `color:${colorCss(String(value), "inherit")};`;
      else if (type === "highlight") style += `background-color:${highlightCss(String(value))};`;
      else if (type === "shading") style += `background-color:${colorCss(String(value), "transparent")};`;
      else if (type === "size") style += `font-size:${Number(value) / 2}pt;`;
      else if (type === "font") style += `font-family:'${String(attrs.name).replace(/[^\p{L}\p{N} .-]/gu, "")}';`;
      else if (type === "letterSpacing") style += `letter-spacing:${twipsCss(Number(value))};`;
      else if (type === "charStyle") {
        const name = this.reader.charStyleName(attrs.styleId);
        if (name === "strong") wrap("strong");
        else if (name === "emphasis") wrap("em");
        else if (name === "code char") wrap("code");
      }
    }
    if (style) html = `<span style="${quote(style)}">${html}</span>`;
    const link = node.marks?.find((mark) => mark.type === "link")?.attrs as { href?: string | null; anchor?: string | null } | undefined;
    const target = link && (link.href ?? "") + (link.anchor ? `#${link.anchor}` : "");
    if (target && !/^\s*(javascript|data|vbscript):/i.test(target)) html = `<a href="${quote(target)}">${html}</a>`;
    return html;
  }
}

export const blocksToHtml = (content: NodeJson[], parts: DocumentParts, options: HtmlExportOptions = {}): string =>
  new HtmlExporter(parts, options).document(content);
