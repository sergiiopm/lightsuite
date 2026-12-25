/**
 * HTML from Word, Google Docs, web pages and Markdown viewers to the document schema.
 * It reads the page as data: nothing is inserted in the DOM and no address is fetched.
 */
import type { DocumentParts, MarkJson, NodeJson, RunProps } from "@/model/document";
import { runPropsToMarkJson } from "../props";
import { createListLevels } from "../styles/defaults";
import { PartsBuilder, type Converted } from "./builder";
import { levelsFromLabel, prepareWordHtml, symbolText } from "./word-html";

export interface HtmlImportOptions {
  /** `merge` keeps emphasis, links and structure; `source` also fonts, sizes and colors. */
  formatting?: "merge" | "source";
}

interface Inline {
  run: RunProps;
  link: string | null;
  charStyle: string | null;
  pre: boolean;
}
interface Block {
  attrs: Record<string, unknown>;
  list: { numId: string; level: number } | null;
}

const BLOCKS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "TABLE", "HR", "SECTION", "ARTICLE",
  "HEADER", "FOOTER", "MAIN", "ASIDE", "NAV", "FIGURE", "FIGCAPTION", "ADDRESS", "DL", "DT", "DD", "FORM", "FIELDSET", "DETAILS",
  "SUMMARY", "CENTER", "BODY",
]);
const SKIPPED = new Set([
  "STYLE", "SCRIPT", "META", "LINK", "TITLE", "HEAD", "TEMPLATE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "CANVAS",
  "VIDEO", "AUDIO", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "COL", "COLGROUP", "XML",
]);
const SAFE_LINK = /^(https?:|mailto:|tel:|ftp:|#)/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const TWIPS: Record<string, number> = { pt: 20, px: 15, in: 1440, cm: 1440 / 2.54, mm: 144 / 2.54, pc: 240, em: 240, rem: 240 };
export function cssTwips(value: string | undefined | null): number | null {
  const match = /^\s*(-?[\d.]+)\s*(pt|px|in|cm|mm|pc|em|rem)?\s*$/i.exec(value ?? "");
  if (!match || (!match[2] && Number(match[1]) !== 0)) return null;
  return Math.round(Number(match[1]) * (TWIPS[match[2]?.toLowerCase()] ?? 0));
}

const NAMED: Record<string, string> = {
  black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080",
  orange: "FFA500", purple: "800080", navy: "000080", maroon: "800000", teal: "008080", silver: "C0C0C0", lime: "00FF00",
  aqua: "00FFFF", cyan: "00FFFF", fuchsia: "FF00FF", magenta: "FF00FF", olive: "808000", pink: "FFC0CB", brown: "A52A2A",
};
export function cssColor(value: string | undefined | null): string | null {
  const text = (value ?? "").trim().toLowerCase();
  if (NAMED[text]) return NAMED[text];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text)?.[1];
  if (hex) return (hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex).toUpperCase();
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+)%?)?\s*\)$/.exec(text);
  if (!rgb || rgb[4] === "0") return null;
  return rgb.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Declarations as written: the DOM drops the `mso-` ones that describe Word's lists. */
function styleOf(element: Element): Map<string, string> {
  const styles = new Map<string, string>();
  for (const declaration of (element.getAttribute("style") ?? "").split(/;(?![^(]*\))/)) {
    const colon = declaration.indexOf(":");
    if (colon > 0) styles.set(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim());
  }
  return styles;
}

class HtmlImporter {
  readonly builder: PartsBuilder;
  private readonly blocks: NodeJson[] = [];
  private line: NodeJson[] = [];
  private lineBlock: Block | null = null;
  /** Word's list ids ("l0 lfo1") to ours. */
  private readonly wordLists = new Map<string, { numId: string; levels: Set<number> }>();
  /** The paragraph being read has its mark deleted in Word, so it goes on in the next one. */
  private isJoined = false;
  /** Style for the paragraphs of a note. */
  private noteStyle: string | null = null;

  constructor(parts: DocumentParts | PartsBuilder, private readonly options: HtmlImportOptions) {
    this.builder = parts instanceof PartsBuilder ? parts : new PartsBuilder(parts);
  }

  convert(root: Element): NodeJson[] {
    this.children(root, { attrs: {}, list: null }, { run: {}, link: null, charStyle: null, pre: false });
    this.flush();
    return this.blocks;
  }

  private nested(root: Element, inline: Inline): NodeJson[] {
    const importer = new HtmlImporter(this.builder, this.options);
    importer.children(root, { attrs: {}, list: null }, inline);
    importer.flush();
    return importer.blocks.length ? importer.blocks : [{ type: "paragraph" }];
  }

  private flush(keepEmpty = false) {
    const content = trimLine(this.line);
    if (content.length || (keepEmpty && this.lineBlock)) {
      const { attrs, list } = this.lineBlock ?? { attrs: {}, list: null };
      this.dropStyleEmphasis(content, attrs.styleId);
      const all = { ...attrs, ...(list && { numbering: list, styleId: attrs.styleId ?? this.builder.style("ListParagraph") }) };
      this.blocks.push({ type: "paragraph", ...(Object.keys(all).length && { attrs: all }), content });
    }
    this.line = [];
    this.lineBlock = null;
  }

  /** HTML has the look of a style as tags around the text. It is not direct formatting. */
  private dropStyleEmphasis(content: NodeJson[], styleId: unknown) {
    const run = this.builder.parts.styles.styles[String(styleId)]?.run;
    for (const node of run?.bold || run?.italic ? content : []) {
      if (node.marks) node.marks = node.marks.filter((mark) => !(mark.type === "bold" && run!.bold) && !(mark.type === "italic" && run!.italic));
      if (!node.marks?.length) delete node.marks;
    }
  }

  private marks({ run, link, charStyle }: Inline): MarkJson[] {
    return [
      ...(link ? [{ type: "link", attrs: link.startsWith("#") ? { anchor: link.slice(1) } : { href: link } }] : []),
      ...(charStyle ? [{ type: "charStyle", attrs: { styleId: charStyle } }] : []),
      ...runPropsToMarkJson(run),
    ];
  }

  private push(node: NodeJson, block: Block, inline: Inline) {
    this.lineBlock ??= block;
    const marks = this.marks(inline);
    this.line.push(marks.length ? { ...node, marks } : node);
  }

  private text(value: string, block: Block, inline: Inline) {
    let text = value;
    if (inline.pre) {
      const lines = text.replace(/\r\n?/g, "\n").split("\n");
      lines.forEach((line, index) => {
        if (index) this.push({ type: "hardBreak" }, block, inline);
        this.withTabs(line, block, inline);
      });
      return;
    }
    text = text.replace(/[ \t\r\n\f]+/g, " ");
    const last = this.line.at(-1);
    if (text.startsWith(" ") && (!last || last.text?.endsWith(" ") || last.type === "hardBreak")) text = text.slice(1);
    if (text) this.push({ type: "text", text }, block, inline);
  }

  private withTabs(text: string, block: Block, inline: Inline) {
    text.split("\t").forEach((piece, index) => {
      if (index) this.push({ type: "tab" }, block, inline);
      if (piece) this.push({ type: "text", text: piece }, block, inline);
    });
  }

  private children(parent: Element, block: Block, inline: Inline) {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) this.text(node.textContent ?? "", block, inline);
      else if (node.nodeType === 1) this.element(node as Element, block, inline);
    }
  }

  private element(element: Element, block: Block, inline: Inline) {
    const tag = element.tagName.toUpperCase();
    if (SKIPPED.has(tag)) return;
    const styles = styleOf(element);
    if (tag === "DL-MATH") {
      const omml = element.getAttribute("data-omml") ?? "";
      this.push({ type: "math", attrs: { omml, display: omml.startsWith("<m:oMathPara") } }, block, { ...inline, link: null });
      return;
    }
    if (element.classList.contains("msoDel")) {
      if (element.querySelector("dl-join")) this.isJoined = true;
      return;
    }
    if (tag === "INS" && element.parentElement?.classList.contains("msoIns")) return this.children(element, block, inline);
    if (/^(?:foot|end)note-list$/i.test(styles.get("mso-element") ?? "")) return;
    if (tag === "A" && this.note(element, styles, block, inline)) return;
    // Hidden text in Word is part of the document.
    const isHidden = styles.get("display") === "none" && styles.get("mso-hide") === "all";
    if ((styles.get("display") === "none" && !isHidden) || styles.get("mso-list")?.toLowerCase() === "ignore" || element.hasAttribute("hidden")) return;
    if (tag === "BR") {
      if (/page-break-before\s*:\s*always/i.test(element.getAttribute("style") ?? "")) this.push({ type: "pageBreak" }, block, inline);
      else if (!element.classList.contains("Apple-interchange-newline")) this.push({ type: "hardBreak" }, block, inline);
      return;
    }
    if (tag === "IMG") return this.image(element, block, inline);
    const next = this.inlineOf(element, tag, styles, inline);
    if (isHidden) next.run.hidden = true;
    if (element.classList.contains("Apple-converted-space")) return this.text(" ", block, next);
    if (styles.get("mso-spacerun") === "yes") {
      this.push({ type: "text", text: (element.textContent ?? "").replace(/[\s\u00a0]/g, " ") || " " }, block, next);
      return;
    }
    const symbols = styles.get("mso-char-type") === "symbol" ? styles.get("mso-symbol-font-family")?.replace(/["']/g, "") : undefined;
    if (symbols && !element.children.length) {
      this.push({ type: "text", text: symbolText(element.textContent ?? "", symbols) }, block, { ...next, run: { ...next.run, font: symbols } });
      return;
    }
    if (styles.get("mso-tab-count")) {
      for (let count = Number(styles.get("mso-tab-count")) || 1; count > 0; count -= 1) this.push({ type: "tab" }, block, next);
      return;
    }
    if (!BLOCKS.has(tag)) return this.children(element, block, next);

    if (tag === "TABLE") return this.table(element as HTMLTableElement, next);
    if (tag === "HR") {
      this.flush();
      this.blocks.push({ type: "paragraph", attrs: { borders: { bottom: { style: "single", size: 6, space: 1, color: "auto" } } } });
      return;
    }
    if (tag === "UL" || tag === "OL") return this.list(element, tag === "OL", block, next);
    // A block inside a list item or a table cell starts where the item does.
    const continuesItem = block.list && !this.line.length && this.lineBlock === block;
    if (!continuesItem && !this.isJoined) this.flush();
    this.isJoined = false;
    const own = this.blockOf(element, tag, styles, block);
    if (tag === "PRE") {
      const source = element.textContent?.replace(/\n$/, "") ?? "";
      this.lineBlock = own;
      this.text(source, own, { ...next, pre: true });
      this.flush(true);
      return;
    }
    const isParagraph = /^(P|H[1-6])$/.test(tag);
    if (isParagraph || !hasBlock(element)) this.lineBlock = own;
    const count = this.blocks.length;
    this.children(element, own, next);
    if (this.isJoined && isParagraph) return;
    this.flush(isParagraph && this.blocks.length === count);
  }

  /** A mark of a note made by Word. The text of the note is at the end of the page. */
  private note(element: Element, styles: Map<string, string>, block: Block, inline: Inline): boolean {
    const [store, id] = styles.has("mso-footnote-id") ? ["footnotes" as const, styles.get("mso-footnote-id")!]
      : styles.has("mso-endnote-id") ? ["endnotes" as const, styles.get("mso-endnote-id")!] : [];
    if (!store || !id) return false;
    const isCustom = !Array.from(element.querySelectorAll("[style]")).some((child) => /mso-special-character\s*:\s*footnote/i.test(child.getAttribute("style") ?? ""));
    if (this.noteStyle) {
      // The mark inside the note, which is written by itself unless it is one's own.
      if (isCustom) this.text(element.textContent ?? "", block, inline);
      return true;
    }
    const source = Array.from(element.ownerDocument.querySelectorAll("div[id]")).find((div) => div.id === id && /note$/i.test(styleOf(div).get("mso-element") ?? ""));
    if (!source) return false;
    const kind = store === "footnotes" ? "Footnote" : "Endnote";
    const importer = new HtmlImporter(this.builder, this.options);
    importer.noteStyle = this.builder.style(`${kind}Text`);
    importer.children(source, { attrs: {}, list: null }, { run: {}, link: null, charStyle: null, pre: false });
    importer.flush();
    const noteId = String(Math.max(0, ...Object.keys(this.builder.parts[store]).map(Number).filter(Number.isFinite)) + 1);
    const content = importer.blocks.length ? importer.blocks : [{ type: "paragraph", attrs: { styleId: importer.noteStyle } }];
    this.builder.set([store, noteId], { type: "doc", content });
    const customMark = isCustom ? (element.textContent ?? "").trim() || null : null;
    this.push(
      { type: store === "footnotes" ? "footnoteRef" : "endnoteRef", attrs: { noteId, customMark } }, block,
      { ...inline, link: null, charStyle: this.builder.style(`${kind}Reference`) },
    );
    return true;
  }

  private inlineOf(element: Element, tag: string, styles: Map<string, string>, inline: Inline): Inline {
    const run: RunProps = { ...inline.run };
    let { link, charStyle, pre } = inline;
    if (tag === "B" || tag === "STRONG" || tag === "TH") run.bold = true;
    if (tag === "I" || tag === "EM" || tag === "CITE" || tag === "VAR") run.italic = true;
    if (tag === "U" || (tag === "INS" && !element.classList.contains("dl-ins"))) run.underline = { style: "single" };
    if (tag === "S" || tag === "STRIKE" || tag === "DEL") run.strike = true;
    if (tag === "SUP") run.vertAlign = "superscript";
    if (tag === "SUB") run.vertAlign = "subscript";
    if (tag === "MARK") run.highlight = "yellow";
    if (tag === "CODE" || tag === "KBD" || tag === "TT" || tag === "SAMP") charStyle = this.builder.style("CodeChar");
    if (tag === "A") {
      const href = element.getAttribute("href")?.trim() ?? "";
      if (href && (SAFE_LINK.test(href) || !HAS_SCHEME.test(href)) && !/[<>\s]/.test(href)) {
        link = href;
        charStyle = this.builder.style("Hyperlink");
      }
    }
    const weight = styles.get("font-weight");
    if (weight) {
      if (/^(bold|bolder|[6-9]00)$/i.test(weight)) run.bold = true;
      else delete run.bold;
    }
    const fontStyle = styles.get("font-style");
    if (fontStyle) {
      if (/italic|oblique/i.test(fontStyle)) run.italic = true;
      else delete run.italic;
    }
    const decoration = `${styles.get("text-decoration") ?? ""} ${styles.get("text-decoration-line") ?? ""}`;
    if (/underline/i.test(decoration) && !link) run.underline = { style: "single" };
    if (/line-through/i.test(decoration)) run.strike = true;
    if (/none/i.test(decoration) && tag !== "A") {
      delete run.underline;
      // The entries of a table of contents are links that do not look like it.
      if (link) charStyle = null;
    }
    const align = styles.get("vertical-align");
    if (align === "super") run.vertAlign = "superscript";
    else if (align === "sub") run.vertAlign = "subscript";
    if (styles.get("text-transform") === "uppercase") run.caps = true;
    if (/small-caps/.test(styles.get("font-variant") ?? "")) run.smallCaps = true;
    if (/^pre/.test(styles.get("white-space") ?? "")) pre = pre || styles.get("white-space") === "pre";
    if (this.options.formatting === "source") {
      const color = cssColor(styles.get("color"));
      if (color && color !== "000000" && !link) run.color = color;
      const background = cssColor(styles.get("background-color") ?? styles.get("background"));
      if (background && background !== "FFFFFF" && !BLOCKS.has(tag) && tag !== "TD" && tag !== "TH") run.shading = background;
      const size = cssTwips(styles.get("font-size"));
      if (size && size > 0) run.size = Math.round(size / 10);
      const font = styles.get("font-family")?.split(",")[0].replace(/["']/g, "").trim();
      if (font && !/^(inherit|initial|var\()/i.test(font)) run.font = font;
    }
    return { run, link, charStyle, pre };
  }

  private blockOf(element: Element, tag: string, styles: Map<string, string>, parent: Block): Block {
    const attrs = { ...parent.attrs };
    const className = element.getAttribute("class") ?? "";
    if (/^H[1-6]$/.test(tag)) attrs.styleId = this.builder.style(`Heading${tag[1]}`);
    else if (tag === "PRE") attrs.styleId = this.builder.style("Code");
    else if (tag === "BLOCKQUOTE") attrs.styleId = this.builder.style("Quote");
    else if (/MsoTitle/.test(className)) attrs.styleId = this.builder.style("Title");
    else if (/MsoSubtitle/.test(className)) attrs.styleId = this.builder.style("Subtitle");
    else if (/Mso(Intense)?Quote/.test(className)) attrs.styleId = this.builder.style("Quote");
    else if (/MsoCaption/.test(className)) attrs.styleId = this.builder.style("Caption");
    else if (/MsoToc[1-9]/.test(className)) attrs.styleId = this.builder.style(`TOC${/MsoToc(\d)/.exec(className)![1]}`);
    else if (this.noteStyle) attrs.styleId = this.noteStyle;
    const align = styles.get("text-align")?.toLowerCase() ?? element.getAttribute("align")?.toLowerCase() ?? (tag === "CENTER" ? "center" : "");
    if (["center", "right", "justify"].includes(align)) attrs.align = align;
    else if (align === "left" || align === "start") delete attrs.align;
    const list = this.wordList(element, styles) ?? parent.list;
    if (!list && this.options.formatting === "source") {
      const left = cssTwips(styles.get("margin-left"));
      const first = cssTwips(styles.get("text-indent"));
      if (left) attrs.indentLeft = left;
      if (first) attrs.firstLine = first;
    }
    return { attrs, list };
  }

  /** Word writes list items as paragraphs with `mso-list:l0 level2 lfo1` and the label as text. */
  private wordList(element: Element, styles: Map<string, string>): Block["list"] {
    const match = /^(l\d+)\s+level(\d+)\s+(lfo\d+)/i.exec(styles.get("mso-list") ?? "");
    if (!match) return null;
    const level = Math.min(8, Number(match[2]) - 1);
    const key = `${match[1]} ${match[3]}`;
    let list = this.wordLists.get(key);
    if (!list) this.wordLists.set(key, (list = { numId: this.builder.list("decimal"), levels: new Set() }));
    if (!list.levels.has(level)) {
      const marker = Array.from(element.querySelectorAll("[style]")).find((child) => /mso-list\s*:\s*ignore/i.test(child.getAttribute("style") ?? ""));
      const label = (marker?.textContent ?? "").replace(/[\s\u00a0]+/g, " ").trim();
      let font = "";
      for (let holder = marker; holder && holder !== element && !font; holder = holder.parentElement ?? undefined) {
        font = styleOf(holder).get("font-family")?.split(",")[0].replace(/["']/g, "").trim() ?? "";
      }
      const definition = this.builder.parts.numbering.lists[list.numId];
      this.builder.set(["numbering", "lists", list.numId], {
        ...definition,
        levels: levelsFromLabel(label, font, definition.levels, level, list.levels),
      });
    }
    list.levels.add(level);
    return { numId: list.numId, level };
  }

  private list(element: Element, ordered: boolean, block: Block, inline: Inline) {
    this.flush();
    const kind = ordered ? "decimal" : "bullet";
    // A list nested in an item, or directly in another list as some editors write it.
    const parentList = element.parentElement?.closest("ul,ol");
    let list = parentList && block.list ? { ...block.list, level: Math.min(8, block.list.level + 1) } : null;
    if (list) {
      const { levels } = this.builder.parts.numbering.lists[list.numId];
      if ((levels[list.level].format === "bullet") === ordered) {
        const changed = createListLevels(kind)[list.level];
        this.builder.set(["numbering", "lists", list.numId, "levels"], levels.map((level, index) => (index === list!.level ? changed : level)));
      }
    } else {
      list = { numId: this.builder.list(kind, ordered ? Number(element.getAttribute("start")) || 1 : 1), level: 0 };
    }
    const { styleId: _style, ...attrs } = block.attrs;
    for (const item of Array.from(element.children)) {
      if (item.tagName === "UL" || item.tagName === "OL") {
        this.list(item, item.tagName === "OL", { attrs, list }, inline);
        continue;
      }
      if (item.tagName !== "LI") {
        this.element(item, { attrs, list }, inline);
        continue;
      }
      const level = Math.min(8, Math.max(list.level, Number(item.getAttribute("aria-level") ?? 0) - 1));
      const own: Block = { attrs, list: { numId: list.numId, level } };
      const count = this.blocks.length;
      this.lineBlock = own;
      this.children(item, own, this.inlineOf(item, "LI", styleOf(item), inline));
      this.flush(this.blocks.length === count);
      // Only the first paragraph of an item has the label.
      for (const extra of this.blocks.slice(count + 1)) {
        const numbering = extra.attrs?.numbering as Block["list"];
        if (extra.type !== "paragraph" || numbering?.numId !== list.numId || numbering.level !== level || extra === this.blocks[count]) continue;
        const { numbering: _numbering, ...rest } = extra.attrs!;
        extra.attrs = { ...rest, indentLeft: 720 * (level + 1) };
      }
    }
  }

  private image(element: Element, block: Block, inline: Inline) {
    const source = element.getAttribute("src") ?? "";
    // file: addresses in Word's HTML point to its temporary folder.
    if (!source || /^(file|javascript|cid):/i.test(source)) {
      const alt = element.getAttribute("alt");
      if (alt) this.text(alt, block, inline);
      return;
    }
    const size = (name: string) => cssTwips(styleOf(element).get(name)) ?? (Number(element.getAttribute(name)) || 0) * 15;
    const [width, height] = [size("width"), size("height")];
    const media = this.builder.media(source);
    this.push({
      type: "image",
      attrs: { mediaId: media.id, width: (width || (height ? height : 4800)) * 635, height: (height || (width ? width : 3600)) * 635, alt: element.getAttribute("alt") },
    }, block, inline);
  }

  private table(element: HTMLTableElement, inline: Inline) {
    this.flush();
    const rows = Array.from(element.querySelectorAll("tr")).filter((row) => row.closest("table") === element);
    if (!rows.length) return;
    const widths: number[] = [];
    let hasBorder = Boolean(Number(element.getAttribute("border")));
    /** Columns still covered by a cell from a row above. */
    const covered: number[] = [];
    const cellInline: Inline = { ...inline, link: null };
    const content = rows.map((row): NodeJson => {
      let column = 0;
      const cells: NodeJson[] = [];
      for (const cell of Array.from(row.children)) {
        if (cell.tagName !== "TD" && cell.tagName !== "TH") continue;
        while (covered[column] > 0) covered[column++] -= 1;
        const colspan = Math.min(63, Number(cell.getAttribute("colspan")) || 1);
        const rowspan = Math.max(1, Number(cell.getAttribute("rowspan")) || 1);
        const styles = styleOf(cell);
        const width = cssTwips(styles.get("width")) ?? (Number(cell.getAttribute("width")) || 0) * 15;
        if (width && colspan === 1) widths[column] ||= width;
        for (let index = 0; index < colspan; index += 1) covered[column + index] = rowspan - 1;
        column += colspan;
        hasBorder ||= [...styles.entries()].some(([name, value]) => name.startsWith("border") && /[1-9]/.test(value) && !/none/.test(value));
        const shading = cssColor(styles.get("background-color") ?? styles.get("background") ?? cell.getAttribute("bgcolor"));
        const align = cell.getAttribute("align") ?? styles.get("text-align");
        const blocks = this.nested(cell, this.inlineOf(cell, cell.tagName, styles, cellInline));
        if (align === "center" || align === "right") {
          for (const block of blocks) if (block.type === "paragraph") block.attrs = { align, ...block.attrs };
        }
        // Word needs a paragraph at the end of every cell.
        if (blocks.at(-1)?.type === "table") blocks.push({ type: "paragraph" });
        cells.push({
          type: "tableCell",
          attrs: { colspan, rowspan, ...(width && { width }), ...(shading && shading !== "FFFFFF" && { shading }) },
          content: blocks,
        });
      }
      for (; column < covered.length; column += 1) if (covered[column] > 0) covered[column] -= 1;
      const header = row.parentElement?.tagName === "THEAD";
      return { type: "tableRow", ...(header && { attrs: { header: true } }), content: cells };
    }).filter((row) => row.content!.length);
    if (!content.length) return;
    const count = covered.length;
    const even = Math.floor(9000 / count);
    const grid = Array.from({ length: count }, (_, index) => widths[index] || even);
    const total = grid.reduce((sum, width) => sum + width, 0);
    const scale = total > 9600 ? 9600 / total : 1;
    this.blocks.push({
      type: "table",
      attrs: {
        styleId: this.builder.style(hasBorder || !element.querySelector("table") ? "TableGrid" : "TableNormal"),
        grid: grid.map((width) => Math.round(width * scale)), layout: "fixed",
      },
      content,
    });
  }
}

const hasBlock = (element: Element): boolean => Array.from(element.children).some((child) => BLOCKS.has(child.tagName.toUpperCase()) || hasBlock(child));

/** Drops the spaces HTML ignores at both ends, and the line break browsers add to empty paragraphs. */
function trimLine(line: NodeJson[]): NodeJson[] {
  const nodes = [...line];
  if (nodes.at(-1)?.type === "hardBreak") nodes.pop();
  const last = nodes.at(-1);
  if (last?.type === "text" && last.text!.endsWith(" ")) {
    const text = last.text!.replace(/ +$/, "");
    if (text) nodes[nodes.length - 1] = { ...last, text };
    else nodes.pop();
  }
  if (nodes.length === 1 && nodes[0].text === "\u00a0") return [];
  return nodes;
}

export function parseHtmlDocument(html: string): Document {
  return new DOMParser().parseFromString(prepareWordHtml(html), "text/html");
}

export function htmlToBlocks(html: string, parts: DocumentParts | PartsBuilder, options: HtmlImportOptions = {}): Converted {
  const importer = new HtmlImporter(parts, options);
  const blocks = importer.convert(parseHtmlDocument(html).body);
  return importer.builder.done(blocks);
}
