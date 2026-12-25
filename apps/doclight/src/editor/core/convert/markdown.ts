/** Markdown (GFM plus footnotes) to and from the document schema. */
import { lexer, type Token, type Tokens } from "marked";
import type { DocumentParts, MarkJson, NodeJson, RunProps } from "@/model/document";
import { runPropsToMarkJson } from "../props";
import { createListLevels, createParts } from "../styles/defaults";
import { PartsBuilder, SOURCE_MEDIA, type Converted } from "./builder";
import { blocksToHtml } from "./html-export";
import { htmlToBlocks } from "./html-import";
import { DocumentReader, inlineText, isDeleted } from "./lists";

const RAW_HTML = "html";
const FRONT_MATTER = "front matter";

interface Inline { run: RunProps; link: string | null; charStyle: string | null }
const PLAIN: Inline = { run: {}, link: null, charStyle: null };
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": "\u00a0" };
const decode = (text: string) => text.replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (entity) => ENTITIES[entity]);

class MarkdownImporter {
  private readonly notes = new Map<string, { id: string | null; text: string }>();

  constructor(private readonly builder: PartsBuilder) {}

  document(source: string): NodeJson[] {
    const blocks: NodeJson[] = [];
    let text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const front = /^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/.exec(text)?.[0];
    if (front) {
      blocks.push({ type: "rawBlock", attrs: { xml: front.trimEnd(), label: FRONT_MATTER, text: "" } });
      text = text.slice(front.length);
    }
    text = text.replace(/^\[\^([^\]\s]+)\]:[ \t]*(.*(?:\n(?:[ \t]+.*))*)\n?/gm, (_match, key: string, body: string) => {
      this.notes.set(key, { id: null, text: body.replace(/\n[ \t]+/g, "\n") });
      return "";
    });
    blocks.push(...this.blocks(lexer(text, { gfm: true }), {}));
    return blocks;
  }

  private paragraph(tokens: Token[] | undefined, attrs: Record<string, unknown>, inline = PLAIN): NodeJson {
    return { type: "paragraph", ...(Object.keys(attrs).length && { attrs }), content: this.inline(tokens ?? [], inline) };
  }

  private blocks(tokens: Token[], attrs: Record<string, unknown>): NodeJson[] {
    return tokens.flatMap((token): NodeJson[] => {
      switch (token.type) {
        case "heading": return [this.paragraph(token.tokens, { ...attrs, styleId: this.builder.style(`Heading${(token as Tokens.Heading).depth}`) })];
        case "paragraph":
        case "text": return [this.paragraph(token.tokens ?? [token], attrs)];
        case "code": {
          const content = (token as Tokens.Code).text.split("\n").flatMap((line, index): NodeJson[] => [
            ...(index ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : []),
          ]);
          return [{ type: "paragraph", attrs: { styleId: this.builder.style("Code") }, content }];
        }
        case "blockquote": return this.blocks(token.tokens ?? [], { ...attrs, styleId: this.builder.style("Quote") });
        case "list": return this.list(token as Tokens.List, null, 0);
        case "table": return [this.table(token as Tokens.Table)];
        case "hr": return [{ type: "paragraph", attrs: { borders: { bottom: { style: "single", size: 6, space: 1, color: "auto" } } } }];
        case "html": return this.html((token as Tokens.HTML).raw);
        default: return [];
      }
    });
  }

  private html(raw: string): NodeJson[] {
    if (typeof DOMParser !== "undefined" && !/^\s*<!--/.test(raw)) {
      const { content } = htmlToBlocks(raw, this.builder, { formatting: "source" });
      if (content.some((block) => block.type !== "paragraph" || block.content?.length)) return content;
    }
    return [{ type: "rawBlock", attrs: { xml: raw.trimEnd(), label: RAW_HTML, text: "" } }];
  }

  private list(token: Tokens.List, parent: string | null, level: number): NodeJson[] {
    const kind = token.ordered ? "decimal" : "bullet";
    let numId = parent;
    if (!numId) numId = this.builder.list(kind, Number(token.start) || 1);
    else {
      const { levels } = this.builder.parts.numbering.lists[numId];
      if ((levels[level].format === "bullet") === token.ordered) {
        const changed = createListLevels(kind)[level];
        this.builder.set(["numbering", "lists", numId, "levels"], levels.map((item, index) => (index === level ? changed : item)));
      }
    }
    const list = numId;
    const styleId = this.builder.style("ListParagraph");
    return token.items.flatMap((item) => {
      const blocks: NodeJson[] = [];
      let labelled = false;
      for (const child of item.tokens) {
        if (child.type === "list") {
          if (!labelled) blocks.push({ type: "paragraph", attrs: { styleId, numbering: { numId: list, level } } });
          labelled = true;
          blocks.push(...this.list(child as Tokens.List, list, Math.min(8, level + 1)));
          continue;
        }
        const own = this.blocks([child], labelled ? { styleId, indentLeft: 720 * (level + 1) } : { styleId, numbering: { numId: list, level } });
        if (!labelled && own.length) {
          if (own[0].type === "paragraph") own[0].attrs = { ...own[0].attrs, numbering: { numId: list, level } };
          if (item.task && !/^[☐☑]/.test(own[0].content?.[0]?.text ?? "")) {
            own[0].content = [{ type: "text", text: item.checked ? "☑ " : "☐ " }, ...(own[0].content ?? [])];
          }
          labelled = true;
        }
        blocks.push(...own);
      }
      return blocks.length ? blocks : [{ type: "paragraph", attrs: { styleId, numbering: { numId: list, level } } }];
    });
  }

  private table(token: Tokens.Table): NodeJson {
    const width = Math.floor(9000 / token.header.length);
    const row = (cells: Tokens.TableCell[], header: boolean): NodeJson => ({
      type: "tableRow",
      ...(header && { attrs: { header: true } }),
      content: cells.map((cell, index) => ({
        type: "tableCell",
        attrs: { width },
        content: [this.paragraph(cell.tokens, token.align[index] && token.align[index] !== "left" ? { align: token.align[index] } : {},
          header ? { ...PLAIN, run: { bold: true } } : PLAIN)],
      })),
    });
    return {
      type: "table",
      attrs: { styleId: this.builder.style("TableGrid"), grid: token.header.map(() => width), layout: "fixed" },
      content: [row(token.header, true), ...token.rows.map((cells) => row(cells, false))],
    };
  }

  private marks({ run, link, charStyle }: Inline): MarkJson[] | undefined {
    const marks = [
      ...(link ? [{ type: "link", attrs: link.startsWith("#") ? { anchor: link.slice(1) } : { href: link } }] : []),
      ...(charStyle ? [{ type: "charStyle", attrs: { styleId: charStyle } }] : []),
      ...runPropsToMarkJson(run),
    ];
    return marks.length ? marks : undefined;
  }

  private node(node: NodeJson, inline: Inline): NodeJson {
    const marks = this.marks(inline);
    return marks ? { ...node, marks } : node;
  }

  private text(value: string, inline: Inline): NodeJson[] {
    return value.split(/(\[\^[^\]\s]+\])/).flatMap((piece): NodeJson[] => {
      const note = /^\[\^(.+)\]$/.exec(piece) && this.notes.get(piece.slice(2, -1));
      if (note) {
        if (note.id === null) {
          note.id = String(Object.keys(this.builder.parts.footnotes).length + 1);
          const styleId = this.builder.style("FootnoteText");
          this.builder.set(["footnotes", note.id], { type: "doc", content: this.blocks(lexer(note.text), { styleId }) });
        }
        const reference = this.builder.style("FootnoteReference");
        return [{ type: "footnoteRef", attrs: { noteId: note.id }, marks: [{ type: "charStyle", attrs: { styleId: reference } }] }];
      }
      const text = decode(piece).replace(/\n/g, " ");
      return text ? [this.node({ type: "text", text }, inline)] : [];
    });
  }

  private inline(tokens: Token[], base: Inline): NodeJson[] {
    let inline = base;
    const nodes: NodeJson[] = [];
    for (const token of tokens) {
      const run = (patch: RunProps) => this.inline(token.type === "strong" || token.type === "em" || token.type === "del" ? token.tokens ?? [] : [], { ...inline, run: { ...inline.run, ...patch } });
      switch (token.type) {
        case "strong": nodes.push(...run({ bold: true })); break;
        case "em": nodes.push(...run({ italic: true })); break;
        case "del": nodes.push(...run({ strike: true })); break;
        case "codespan":
          nodes.push(this.node({ type: "text", text: decode((token as Tokens.Codespan).text) }, { ...inline, charStyle: this.builder.style("CodeChar") }));
          break;
        case "br": nodes.push({ type: "hardBreak" }); break;
        case "link": {
          const { href } = token as Tokens.Link;
          const safe = !/^\s*(javascript|data|vbscript):/i.test(href);
          nodes.push(...this.inline(token.tokens ?? [], safe ? { ...inline, link: href, charStyle: this.builder.style("Hyperlink") } : inline));
          break;
        }
        case "image": {
          const { href, text } = token as Tokens.Image;
          nodes.push(this.node({ type: "image", attrs: { mediaId: this.builder.media(href).id, width: 3_048_000, height: 2_286_000, alt: text } }, inline));
          break;
        }
        case "html": {
          const tag = /^<(\/?)(\w+)/.exec(token.raw);
          const toggles: Record<string, RunProps> = {
            u: { underline: { style: "single" } }, sub: { vertAlign: "subscript" }, sup: { vertAlign: "superscript" }, mark: { highlight: "yellow" },
          };
          const name = tag?.[2].toLowerCase() ?? "";
          if (name === "br") nodes.push({ type: "hardBreak" });
          else if (toggles[name]) {
            const next: RunProps = { ...inline.run, ...toggles[name] };
            if (tag![1]) for (const key of Object.keys(toggles[name])) delete next[key as keyof RunProps];
            inline = { ...inline, run: next };
          } else nodes.push({ type: "rawInline", attrs: { xml: token.raw, label: RAW_HTML, text: "" } });
          break;
        }
        case "checkbox": break;
        case "escape": nodes.push(...this.text((token as Tokens.Escape).text, inline)); break;
        default:
          if ("tokens" in token && token.tokens) nodes.push(...this.inline(token.tokens, inline));
          else nodes.push(...this.text("text" in token ? String(token.text) : token.raw, inline));
      }
    }
    return nodes;
  }
}

export function markdownToDocument(markdown: string, parts: DocumentParts = createParts()): Converted {
  const builder = new PartsBuilder(parts);
  return builder.done(new MarkdownImporter(builder).document(markdown));
}

const escapeText = (text: string) =>
  text.replace(/([\\`*_[\]<])/g, "\\$1").replace(/~~/g, "\\~\\~").replace(/\u00a0/g, "&nbsp;");
/** Characters that only mean something at the start of a line. */
const escapeStart = (line: string) => line.replace(/^(\s*)(#{1,6}\s|[-+]\s|>|(?:-{3,}|={3,})$|\|)/, "$1\\$2").replace(/^(\s*\d+)([.)]\s)/, "$1\\$2");

class MarkdownExporter {
  private readonly reader: DocumentReader;
  private readonly notes: string[] = [];

  constructor(private readonly parts: DocumentParts) {
    this.reader = new DocumentReader(parts);
  }

  document(nodes: NodeJson[]): string {
    let text = this.blocks(nodes);
    this.notes.forEach((id, index) => {
      const body = this.blocks(this.parts.footnotes[id]?.content ?? this.parts.endnotes[id]?.content ?? []).trim().replace(/\n/g, "\n    ");
      text += `${index ? "\n" : "\n\n"}[^${index + 1}]: ${body}`;
    });
    return `${text.trim()}\n`;
  }

  private blocks(nodes: NodeJson[]): string {
    let text = "";
    let previous = "";
    let list = "";
    let bulletMarker = "-";
    /** Column where the text of each open list level starts. */
    const indents: number[] = [];
    const add = (block: string, kind: string) => {
      if (text) text += previous.startsWith("list") && kind === "list" ? "\n" : "\n\n";
      text += block;
      previous = kind;
    };
    for (const node of nodes) {
      if (node.type === "table") add(this.table(node), "table");
      else if (node.type === "rawBlock") {
        const { label, xml, text: shown } = (node.attrs ?? {}) as { label?: string; xml?: string; text?: string };
        const own = label === RAW_HTML || label === FRONT_MATTER ? xml : shown;
        if (own) add(own, "raw");
      } else if (node.type === "sdtBlock") {
        const inner = this.blocks(node.content ?? []);
        if (inner) add(inner, "sdt");
      } else if (node.type === "paragraph") {
        const read = this.reader.paragraph(node);
        const content = this.inline(node.content);
        if (read.heading !== null) add(`${"#".repeat(Math.min(6, read.heading + 1))} ${content.replace(/ *\\\n/g, " ")}`, "heading");
        else if (read.styleName === "code") add(`${fence(inlineText(node.content))}\n${inlineText(node.content)}\n${fence(inlineText(node.content))}`, "code");
        else if (read.list) {
          const { level, bullet, value, numId } = read.list;
          if (numId !== list) {
            // Two lists in a row need different markers to stay apart.
            bulletMarker = previous.startsWith("list") && bulletMarker === "-" ? "+" : "-";
            previous = "";
          }
          list = numId;
          const marker = bullet ? bulletMarker : `${value}.`;
          indents.length = Math.min(indents.length, level + 1);
          const start = level ? (indents[level - 1] ?? level * 2) : 0;
          indents[level] = start + marker.length + 1;
          const task = content.replace(/^☐ /, "[ ] ").replace(/^☑ /, "[x] ");
          add(`${" ".repeat(start)}${marker} ${task.replace(/\n/g, `\n${" ".repeat(indents[level])}`)}`, "list");
        } else if (!content) {
          if (read.props.borders?.bottom) add("---", "rule");
        } else if (previous === "list" && node.attrs?.indentLeft && indents.length) {
          add(content.split("\n").map((line) => " ".repeat(indents.at(-1)!) + line).join("\n"), "item");
          previous = "list-continued";
        } else if (read.styleName === "quote") {
          const quoted = `> ${escapeStart(content).replace(/\n/g, "\n> ")}`;
          if (previous === "quote") text += `\n>\n${quoted}`;
          else add(quoted, "quote");
        } else add(content.split("\n").map(escapeStart).join("\n"), "paragraph");
      }
    }
    return text;
  }

  private table(node: NodeJson): string {
    const rows = node.content ?? [];
    const cells = rows.flatMap((row) => row.content ?? []);
    const isSimple = cells.every((cell) => (Number(cell.attrs?.colspan ?? 1)) === 1 && (Number(cell.attrs?.rowspan ?? 1)) === 1 &&
      cell.content?.every((block) => block.type === "paragraph" && !this.reader.resolver.numberingOf(block.attrs ?? {})));
    if (!isSimple) return blocksToHtml([node], this.parts);
    const width = Math.max(...rows.map((row) => row.content?.length ?? 0));
    const lines = rows.map((row, index) => {
      const values = (row.content ?? []).map((cell) =>
        (cell.content ?? []).map((block) => this.inline(index ? block.content : block.content?.map(withoutBold)).replace(/\\\n/g, "<br>")).join("<br>").replace(/\|/g, "\\|").trim());
      while (values.length < width) values.push("");
      return `| ${values.join(" | ")} |`;
    });
    const aligns = Array.from({ length: width }, (_, index) => {
      const align = rows[0]?.content?.[index]?.content?.[0]?.attrs?.align;
      return align === "center" ? ":---:" : align === "right" ? "---:" : "---";
    });
    lines.splice(1, 0, `| ${aligns.join(" | ")} |`);
    return lines.join("\n");
  }

  private inline(nodes: NodeJson[] | undefined): string {
    let text = "";
    let open: string[] = [];
    let link: string | null = null;
    const close = (count: number) => {
      // Emphasis cannot end in a space.
      const trailing = /[ \t]*$/.exec(text)![0];
      if (count < open.length && trailing) text = text.slice(0, -trailing.length);
      while (open.length > count) {
        const tag = open.pop()!;
        text += tag.startsWith("<") ? tag.replace("<", "</") : tag;
      }
      if (trailing && !text.endsWith(trailing)) text += trailing;
    };
    const flat = (items: NodeJson[]): NodeJson[] => items.flatMap((node) => (node.type === "field" ? flat(node.content ?? []) : [node]));
    for (const node of flat(nodes ?? [])) {
      if (isDeleted(node)) continue;
      const target = linkTarget(node);
      const isCode = node.marks?.some((mark) => mark.type === "charStyle" && this.reader.charStyleName(mark.attrs?.styleId) === "code char");
      const content = isCode && node.text ? codeSpan(node.text) : this.leaf(node);
      if (!content) continue;
      const tags = node.type === "footnoteRef" || node.type === "endnoteRef" ? [] : this.tags(node);
      if (target !== link) {
        close(0);
        if (link !== null) text += `](${link})`;
        if (target !== null) text += "[";
        link = target;
      }
      let shared = 0;
      while (shared < open.length && open[shared] === tags[shared]) shared += 1;
      close(shared);
      const added = tags.slice(shared);
      const leading = added.length ? /^[ \t]*/.exec(content)![0] : "";
      text += leading;
      if (content.length === leading.length) continue;
      text += added.join("") + content.slice(leading.length);
      open = [...open, ...added];
    }
    close(0);
    if (link !== null) text += `](${link})`;
    return text.replace(/(?:\\\n)+$/, "");
  }

  private tags(node: NodeJson): string[] {
    const tags: string[] = [];
    const on = (type: string) => node.marks?.find((mark) => mark.type === type)?.attrs;
    const styleName = this.reader.charStyleName(on("charStyle")?.styleId);
    if (on("bold")?.on || styleName === "strong") tags.push("**");
    if (on("italic")?.on || styleName === "emphasis") tags.push("*");
    if (on("strike")?.on || on("doubleStrike")?.on) tags.push("~~");
    if (on("underline") && on("underline")?.style !== "none") tags.push("<u>");
    if (on("vertAlign")) tags.push(on("vertAlign")?.value === "superscript" ? "<sup>" : "<sub>");
    return tags;
  }

  private leaf(node: NodeJson): string {
    const attrs = node.attrs ?? {};
    switch (node.type) {
      case "text": return escapeText(node.text ?? "");
      case "tab": return " ";
      case "hardBreak": return "\\\n";
      case "noBreakHyphen": return "\u2011";
      case "rawInline": return attrs.label === RAW_HTML ? String(attrs.xml) : escapeText(String(attrs.text ?? ""));
      case "footnoteRef":
      case "endnoteRef":
        if (!this.notes.includes(String(attrs.noteId))) this.notes.push(String(attrs.noteId));
        return `[^${this.notes.indexOf(String(attrs.noteId)) + 1}]`;
      case "image": {
        const id = String(attrs.mediaId ?? "");
        return `![${escapeText(String(attrs.alt ?? ""))}](${id.startsWith(SOURCE_MEDIA) ? id.slice(SOURCE_MEDIA.length) : id})`;
      }
      case "math": return `$${omathText(String(attrs.omml))}$`;
      case "shape": return attrs.textDoc ? escapeText(((attrs.textDoc as NodeJson).content ?? []).map((block) => inlineText(block.content)).join(" ")) : "";
      default: return "";
    }
  }
}

const omathText = (omml: string) => [...omml.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)].map((match) => decode(match[1])).join("");
const withoutBold = (node: NodeJson): NodeJson => ({ ...node, marks: node.marks?.filter((mark) => mark.type !== "bold") });
const linkTarget = (node: NodeJson): string | null => {
  const link = node.marks?.find((mark) => mark.type === "link")?.attrs as { href?: string | null; anchor?: string | null } | undefined;
  return link ? ((link.href ?? "") + (link.anchor ? `#${link.anchor}` : "")).replace(/[()\s]/g, encodeURIComponent) : null;
};
const longest = (text: string) => Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
const fence = (text: string) => "`".repeat(Math.max(3, longest(text) + 1));
const codeSpan = (text: string) => {
  const ticks = "`".repeat(longest(text) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return ticks + pad + text + pad + ticks;
};

export const blocksToMarkdown = (content: NodeJson[], parts: DocumentParts): string => new MarkdownExporter(parts).document(content);
