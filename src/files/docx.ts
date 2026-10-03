import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  type ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  type IRunOptions,
  UnderlineType,
  WidthType,
} from "docx";
import mammoth from "mammoth";
import { applyDocxColors, cssColorToHex, highlightNameForHex, prepareDocxColors } from "@/files/docx-colors";
import { getTextAlign, parseHtml } from "@/files/html";
import { sanitizeDocumentHref } from "@/lib/open-url";

interface Marks {
  bold: boolean;
  italics: boolean;
  underline: boolean;
  link: boolean;
  color?: string;
  background?: string;
}

function backgroundProps(background: string | undefined): Pick<IRunOptions, "highlight" | "shading"> {
  if (!background) return {};
  const highlight = highlightNameForHex(background) as IRunOptions["highlight"];
  return highlight
    ? { highlight }
    : { shading: { type: ShadingType.CLEAR, fill: background, color: "auto" } };
}

function alignmentOf(element: Element) {
  switch (getTextAlign(element)) {
    case "center":
      return AlignmentType.CENTER;
    case "right":
      return AlignmentType.RIGHT;
    case "left":
      return AlignmentType.LEFT;
    default:
      return undefined;
  }
}

function runFromText(text: string, marks: Marks, locale: string): TextRun | null {
  if (!text) return null;
  return new TextRun({
    text,
    bold: marks.bold || undefined,
    italics: marks.italics || undefined,
    underline: (marks.underline || marks.link) ? { type: UnderlineType.SINGLE } : undefined,
    color: marks.link ? "0563C1" : marks.color,
    ...backgroundProps(marks.background),
    language: { value: locale },
  });
}

function collectRuns(node: Node, marks: Marks, locale: string): TextRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const run = runFromText(node.textContent ?? "", marks, locale);
    return run ? [run] : [];
  }

  if (!(node instanceof HTMLElement)) {
    return [];
  }

  if (node.tagName === "BR") {
    return [new TextRun({ break: 1 })];
  }

  const next = nextMarks(node, marks);
  return Array.from(node.childNodes).flatMap((child) => collectRuns(child, next, locale));
}

function nextMarks(node: HTMLElement, marks: Marks): Marks {
  const next: Marks = { ...marks };
  const tag = node.tagName;
  const style = node.getAttribute("style") ?? "";

  if (tag === "STRONG" || tag === "B" || /font-weight:\s*(bold|[7-9]00)/i.test(style)) {
    next.bold = true;
  }
  if (tag === "EM" || tag === "I" || /font-style:\s*italic/i.test(style)) {
    next.italics = true;
  }
  if (tag === "U" || /text-decoration:\s*underline/i.test(style)) {
    next.underline = true;
  }
  const color = cssColorToHex(node.style.color);
  if (color) next.color = color;
  const background = cssColorToHex(node.style.backgroundColor);
  if (background) next.background = background;
  if (tag === "A" && sanitizeDocumentHref(node.getAttribute("href"))) {
    next.link = true;
  }
  return next;
}

function collectChildren(node: Node, marks: Marks, locale: string): ParagraphChild[] {
  if (node instanceof HTMLElement && node.tagName === "BR") {
    return [new TextRun({ break: 1 })];
  }

  if (node instanceof HTMLElement && node.tagName === "A") {
    const href = sanitizeDocumentHref(node.getAttribute("href"));
    const next = nextMarks(node, marks);
    const runs = Array.from(node.childNodes).flatMap((child) => collectRuns(child, next, locale));
    if (!href) return runs;
    return [
      new ExternalHyperlink({
        link: href,
        children: runs.length > 0 ? runs : [new TextRun({ text: href, color: "0563C1", underline: { type: UnderlineType.SINGLE } })],
      }),
    ];
  }

  if (node instanceof HTMLElement) {
    const next = nextMarks(node, marks);
    return Array.from(node.childNodes).flatMap((child) => collectChildren(child, next, locale));
  }

  return collectRuns(node, marks, locale);
}

/** How the paragraphs of a block are written: body text or the inside of a table cell. */
interface BlockStyle {
  bold: boolean;
  spacingAfter: number;
}

const BODY_STYLE: BlockStyle = { bold: false, spacingAfter: 200 };

function paragraphFromElement(
  element: HTMLElement,
  locale: string,
  options: {
    heading?: (typeof HeadingLevel)[keyof typeof HeadingLevel];
    numbering?: { reference: string; level: number };
  } = {},
  style: BlockStyle = BODY_STYLE,
): Paragraph {
  const children = collectChildren(element, { bold: style.bold, italics: false, underline: false, link: false }, locale);
  return new Paragraph({
    heading: options.heading,
    numbering: options.numbering,
    alignment: alignmentOf(element),
    children: children.length > 0 ? children : [new TextRun("")],
    spacing: { after: style.spacingAfter },
  });
}

function tableFromElement(table: HTMLTableElement, locale: string): Table {
  const rows = Array.from(table.rows).map((row, index) => {
    const isHeader = Array.from(row.cells).every((cell) => cell.tagName === "TH");
    return new TableRow({
      tableHeader: index === 0 && isHeader,
      children: Array.from(row.cells).map((cell) => {
        const style: BlockStyle = { bold: cell.tagName === "TH", spacingAfter: 0 };
        const blocks = convertBlocks(cell.childNodes, locale, 0, style);
        // Word requires every cell to end with a paragraph.
        if (blocks.length === 0 || blocks[blocks.length - 1] instanceof Table) {
          blocks.push(new Paragraph({}));
        }
        return new TableCell({
          children: blocks,
          columnSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
          rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
          shading: cell.tagName === "TH" ? { type: ShadingType.CLEAR, fill: "F2F2F2", color: "auto" } : undefined,
          margins: { top: 60, bottom: 60, left: 100, right: 100 },
        });
      }),
    });
  });

  return new Table({
    rows,
    width: { size: 100, type: WidthType.PERCENTAGE },
  });
}

function convertBlocks(
  nodes: NodeListOf<ChildNode> | ChildNode[],
  locale: string,
  listLevel = 0,
  style: BlockStyle = BODY_STYLE,
): Array<Paragraph | Table> {
  const blocks: Array<Paragraph | Table> = [];

  for (const node of Array.from(nodes)) {
    if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim()) {
      blocks.push(
        new Paragraph({
          children: [new TextRun({ text: node.textContent ?? "", bold: style.bold || undefined })],
          spacing: { after: style.spacingAfter },
        }),
      );
      continue;
    }

    if (!(node instanceof HTMLElement)) continue;

    const tag = node.tagName;
    if (tag === "H1") {
      blocks.push(paragraphFromElement(node, locale, { heading: HeadingLevel.HEADING_1 }, style));
    } else if (tag === "H2") {
      blocks.push(paragraphFromElement(node, locale, { heading: HeadingLevel.HEADING_2 }, style));
    } else if (tag === "H3" || tag === "H4" || tag === "H5" || tag === "H6") {
      blocks.push(paragraphFromElement(node, locale, { heading: HeadingLevel.HEADING_3 }, style));
    } else if (tag === "P") {
      blocks.push(paragraphFromElement(node, locale, {}, style));
    } else if (node instanceof HTMLTableElement) {
      blocks.push(tableFromElement(node, locale));
      // Two consecutive tables would merge in Word.
      blocks.push(new Paragraph({}));
    } else if (tag === "UL" || tag === "OL") {
      const reference = tag === "UL" ? "bullets" : "numbers";
      for (const item of Array.from(node.children)) {
        if (!(item instanceof HTMLElement) || item.tagName !== "LI") continue;
        const nestedLists = Array.from(item.children).filter(
          (child) => child.tagName === "UL" || child.tagName === "OL",
        );
        const content = item.cloneNode(true) as HTMLElement;
        for (const nested of Array.from(content.children)) {
          if (nested.tagName === "UL" || nested.tagName === "OL") {
            nested.remove();
          }
        }
        blocks.push(
          paragraphFromElement(content, locale, {
            numbering: { reference, level: Math.min(listLevel, 2) },
          }, style),
        );
        for (const nested of nestedLists) {
          blocks.push(...convertBlocks([nested], locale, listLevel + 1, style));
        }
      }
    } else if (tag === "BLOCKQUOTE" || tag === "DIV" || tag === "SECTION") {
      const nested = convertBlocks(node.childNodes, locale, listLevel, style);
      if (nested.length > 0) {
        blocks.push(...nested);
      } else {
        blocks.push(paragraphFromElement(node, locale, {}, style));
      }
    }
  }

  return blocks;
}

export async function htmlToDocxBytes(html: string, locale = "es-ES"): Promise<Uint8Array> {
  const documentHtml = parseHtml(html);
  const children = convertBlocks(documentHtml.body.childNodes, locale);
  const doc = new Document({
    styles: {
      default: {
        document: {
          run: {
            language: { value: locale },
          },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: [0, 1, 2].map((level) => ({
            level,
            format: LevelFormat.BULLET,
            text: level === 1 ? "o" : "•",
            alignment: AlignmentType.LEFT,
            style: {
              paragraph: {
                indent: { left: 720 * (level + 1), hanging: 360 },
              },
            },
          })),
        },
        {
          reference: "numbers",
          levels: [0, 1, 2].map((level) => ({
            level,
            format: level === 1 ? LevelFormat.LOWER_LETTER : LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.LEFT,
            style: {
              paragraph: {
                indent: { left: 720 * (level + 1), hanging: 360 },
              },
            },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
            },
          },
        },
        children: children.length > 0 ? children : [new Paragraph({})],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function docxBytesToHtml(bytes: Uint8Array): Promise<string> {
  const prepared = await prepareDocxColors(bytes.slice());
  const copy = prepared.bytes.slice();
  const result = await mammoth.convertToHtml(
    { arrayBuffer: copy.buffer as ArrayBuffer },
    { styleMap: prepared.styleMap },
  );
  const html = applyDocxColors(result.value, prepared.styles);
  return html.trim() ? html : "<p></p>";
}
