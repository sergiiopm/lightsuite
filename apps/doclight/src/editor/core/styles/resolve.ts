/**
 * Effective formatting, in Word's order: document defaults, table style, paragraph style
 * chain, numbering, character style, direct formatting. The stylesheet in `css.ts`
 * reproduces the same result; this is the reference for queries, layout and tests.
 */
import type { Attrs, Mark } from "@tiptap/pm/model";
import type {
  DocumentParts, Numbering, NumberingLevel, ParagraphProps, RunProps, Style, StyleSheet, TableRegion, TableStyleProps,
  TabStop,
} from "@/model/document";
import { NO_NUMBERING, TOGGLE_KEYS, attrsToParagraphProps, charStyleOf, marksToRunProps } from "../props";

export interface TableContext {
  styleId: string | null;
  regions: readonly TableRegion[];
}

/** Later wins, as listed in ECMA-376 17.7.6. */
export const REGION_ORDER: readonly TableRegion[] = [
  "band1Vert", "band2Vert", "band1Horz", "band2Horz", "firstRow", "lastRow", "firstCol", "lastCol",
  "nwCell", "neCell", "swCell", "seCell",
];

function mergeTabs(base: TabStop[] | undefined, next: TabStop[]): TabStop[] {
  const byPos = new Map((base ?? []).map((tab) => [tab.pos, tab]));
  for (const tab of next) {
    if (tab.align === "clear") byPos.delete(tab.pos);
    else byPos.set(tab.pos, tab);
  }
  return [...byPos.values()].sort((a, b) => a.pos - b.pos);
}

/** Borders merge by side and tabs by position; the rest replaces. */
export function mergeParagraph(base: ParagraphProps, next: ParagraphProps | undefined): ParagraphProps {
  if (!next) return base;
  const merged = { ...base };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  }
  if (next.borders && base.borders) merged.borders = { ...base.borders, ...next.borders };
  if (next.tabs) merged.tabs = mergeTabs(base.tabs, next.tabs);
  return merged;
}

export function mergeRun(base: RunProps, next: RunProps | undefined): RunProps {
  if (!next) return base;
  const merged = { ...base };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  }
  return merged;
}

/** What Word uses for text when the file names no font or size. */
const WORD_RUN: RunProps = { font: "Times New Roman", size: 20 };

/** Defaults in effect. The sheet keeps only what the file says, so that saving adds nothing. */
export const defaultRun = ({ defaults }: Pick<StyleSheet, "defaults">): RunProps => mergeRun(WORD_RUN, defaults.run);

export interface ResolvedStyle {
  run: RunProps;
  /** Includes the indents of the list the style is linked to. */
  paragraph: ParagraphProps;
  /** The same without those indents, for paragraphs that switch the list off. */
  paragraphWithoutList: ParagraphProps;
}

export const isNumbered = (
  numbering: ParagraphProps["numbering"],
): numbering is { numId: string; level: number } => Boolean(numbering && numbering.numId !== NO_NUMBERING);

export class StyleResolver {
  private readonly defaultRun: RunProps;
  private readonly resolved = new Map<string, ResolvedStyle>();
  private readonly tables = new Map<string, ResolvedTableStyle>();

  constructor(
    readonly sheet: StyleSheet,
    readonly numbering: Numbering,
  ) {
    this.defaultRun = defaultRun(sheet);
  }

  /** From the root of the `basedOn` chain to the style itself. */
  chain(id: string | null | undefined): Style[] {
    const chain: Style[] = [];
    const seen = new Set<string>();
    for (let style = id ? this.sheet.styles[id] : undefined; style && !seen.has(style.id);) {
      seen.add(style.id);
      chain.unshift(style);
      style = style.basedOn ? this.sheet.styles[style.basedOn] : undefined;
    }
    return chain;
  }

  level(numbering: ParagraphProps["numbering"]): NumberingLevel | undefined {
    return isNumbered(numbering) ? this.numbering.lists[numbering.numId]?.levels[numbering.level] : undefined;
  }

  /** The style chain alone, without the document defaults. */
  style(id: string | null | undefined): ResolvedStyle {
    const key = id ?? "";
    let result = this.resolved.get(key);
    if (!result) {
      let run: RunProps = {};
      let paragraph: ParagraphProps = {};
      let plain: ParagraphProps = {};
      for (const style of this.chain(id)) {
        run = mergeRun(run, style.run);
        // A style's own indents win over those of the list it names.
        paragraph = mergeParagraph(paragraph, this.level(style.paragraph?.numbering)?.paragraph);
        paragraph = mergeParagraph(paragraph, style.paragraph);
        plain = mergeParagraph(plain, style.paragraph);
        // A style that takes the list off takes its indents too.
        if (style.paragraph?.numbering && !isNumbered(style.paragraph.numbering)) paragraph = plain;
      }
      result = { run, paragraph, paragraphWithoutList: plain };
      this.resolved.set(key, result);
    }
    return result;
  }

  paragraphStyleId(attrs: Attrs): string {
    const id = attrs.styleId as string | null;
    return id && this.sheet.styles[id] ? id : this.sheet.defaultParagraphStyle;
  }

  /** Level of a paragraph in the outline, 0-8, or 9 for body text. In a built-in heading, Word ignores what the paragraph says. */
  outlineOf(attrs: Attrs): number {
    const id = this.paragraphStyleId(attrs);
    const own = this.style(id).paragraph.outlineLevel ?? 9;
    return /^heading [1-9]$/i.test(this.sheet.styles[id]?.name.trim() ?? "") ? own : (attrs.outlineLevel as number | null | undefined) ?? own;
  }

  /** The list reference in effect, from the paragraph or its style. */
  numberingOf(attrs: Attrs): { numId: string; level: number } | null {
    const own = attrs.numbering as ParagraphProps["numbering"];
    if (own) return isNumbered(own) ? own : null;
    const inherited = this.style(this.paragraphStyleId(attrs)).paragraph.numbering;
    return isNumbered(inherited) ? inherited : null;
  }

  tableStyle(id: string | null | undefined): ResolvedTableStyle {
    const key = id ?? "";
    let result = this.tables.get(key);
    if (!result) {
      result = { run: {}, paragraph: {}, table: {} };
      for (const style of this.chain(id)) {
        const table: TableStyleProps = result.table;
        const regions: NonNullable<TableStyleProps["regions"]> = { ...table.regions };
        for (const [name, region] of Object.entries(style.table?.regions ?? {})) {
          const base = regions[name as TableRegion];
          regions[name as TableRegion] = {
            ...base, ...region,
            run: mergeRun(base?.run ?? {}, region.run),
            paragraph: mergeParagraph(base?.paragraph ?? {}, region.paragraph),
            borders: { ...base?.borders, ...region.borders },
          };
        }
        result = {
          run: mergeRun(result.run, style.run),
          paragraph: mergeParagraph(result.paragraph, style.paragraph),
          table: { ...table, ...style.table, borders: { ...table.borders, ...style.table?.borders }, regions },
        };
      }
      this.tables.set(key, result);
    }
    return result;
  }

  private tableLevel(context: TableContext | null | undefined): { run: RunProps; paragraph: ParagraphProps } {
    if (!context) return { run: {}, paragraph: {} };
    const style = this.tableStyle(context.styleId);
    let { run, paragraph } = style;
    for (const name of REGION_ORDER) {
      if (!context.regions.includes(name)) continue;
      run = mergeRun(run, style.table.regions?.[name]?.run);
      paragraph = mergeParagraph(paragraph, style.table.regions?.[name]?.paragraph);
    }
    return { run, paragraph };
  }

  resolveParagraph(attrs: Attrs, table?: TableContext | null): ParagraphProps {
    const style = this.style(this.paragraphStyleId(attrs));
    const direct = attrsToParagraphProps(attrs);
    const removed = direct.numbering && !isNumbered(direct.numbering);
    let props = mergeParagraph(this.sheet.defaults.paragraph, this.tableLevel(table).paragraph);
    props = mergeParagraph(props, removed ? style.paragraphWithoutList : style.paragraph);
    if (isNumbered(direct.numbering)) props = mergeParagraph(props, this.level(direct.numbering)?.paragraph);
    props = mergeParagraph(props, direct);
    if (removed) props.numbering = null;
    return props;
  }

  resolveRun(attrs: Attrs, direct: RunProps, charStyle?: string | null, table?: TableContext | null): RunProps {
    const levels = [
      this.tableLevel(table).run,
      this.style(this.paragraphStyleId(attrs)).run,
      charStyle ? this.style(charStyle).run : {},
    ];
    let run = this.defaultRun;
    for (const level of levels) run = mergeRun(run, level);
    // Toggle properties switch off when two style levels both turn them on.
    for (const key of TOGGLE_KEYS) {
      const set = levels.filter((level) => level[key] !== undefined);
      if (set.length > 1) run = { ...run, [key]: set.filter((level) => level[key]).length % 2 === 1 };
    }
    return mergeRun(run, direct);
  }

  resolveMarks(attrs: Attrs, marks: readonly Mark[], table?: TableContext | null): RunProps {
    return this.resolveRun(attrs, marksToRunProps(marks), charStyleOf(marks), table);
  }

  /** Style by built-in name ("heading 1"), which does not change with Word's language. */
  byName(name: string, type?: Style["type"]): Style | undefined {
    const wanted = name.toLowerCase();
    return Object.values(this.sheet.styles).find(
      (style) => style.name.toLowerCase() === wanted && (!type || style.type === type),
    );
  }
}

export interface ResolvedTableStyle {
  run: RunProps;
  paragraph: ParagraphProps;
  table: TableStyleProps;
}

const resolvers = new WeakMap<StyleSheet, StyleResolver>();

export function getResolver(parts: Pick<DocumentParts, "styles" | "numbering">): StyleResolver {
  let resolver = resolvers.get(parts.styles);
  if (!resolver || resolver.numbering !== parts.numbering) {
    resolver = new StyleResolver(parts.styles, parts.numbering);
    resolvers.set(parts.styles, resolver);
  }
  return resolver;
}
