/** Reading helpers shared by the exporters. They work on JSON, so files convert without an editor. */
import type { DocumentParts, NodeJson, ParagraphProps } from "@/model/document";
import { ListCounter } from "../numbering/counter";
import { getResolver, type StyleResolver } from "../styles/resolve";

export interface ReadParagraph {
  /** 0-8 for headings. */
  heading: number | null;
  list: { numId: string; level: number; bullet: boolean; label: string; value: number } | null;
  styleName: string;
  props: ParagraphProps;
}

export class DocumentReader {
  readonly resolver: StyleResolver;
  private readonly counter: ListCounter;

  constructor(readonly parts: DocumentParts) {
    this.resolver = getResolver(parts);
    this.counter = new ListCounter(parts.numbering);
  }

  /** Must be called once per paragraph, in order, because it counts list items. */
  paragraph(node: NodeJson): ReadParagraph {
    const attrs = node.attrs ?? {};
    const props = this.resolver.resolveParagraph(attrs);
    const item = this.resolver.numberingOf(attrs);
    const level = this.resolver.level(item);
    const styleName = this.resolver.sheet.styles[this.resolver.paragraphStyleId(attrs)]?.name.toLowerCase() ?? "";
    return {
      heading: props.outlineLevel !== undefined && props.outlineLevel <= 8 ? props.outlineLevel : styleName === "title" ? 0 : null,
      list: item && level ? { ...item, bullet: level.format === "bullet", label: this.counter.next(item), value: this.counter.value } : null,
      styleName,
      props,
    };
  }

  charStyleName(id: unknown): string {
    return this.resolver.sheet.styles[String(id)]?.name.toLowerCase() ?? "";
  }
}

const LEAF_TEXT: Record<string, string> = {
  tab: "\t", hardBreak: "\n", pageBreak: "\n", columnBreak: "\n", noBreakHyphen: "\u2011", softHyphen: "\u00ad",
};
export const isDeleted = (node: NodeJson) => node.marks?.some((mark) => mark.type === "deletion") ?? false;

export function inlineText(nodes: NodeJson[] | undefined): string {
  return (nodes ?? []).map((node) => {
    if (isDeleted(node)) return "";
    if (node.type === "field") return inlineText(node.content);
    return node.text ?? LEAF_TEXT[node.type] ?? (node.type === "rawInline" ? String(node.attrs?.text ?? "") : "");
  }).join("");
}
