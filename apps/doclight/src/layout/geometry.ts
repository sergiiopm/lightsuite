/** Section properties to page geometry, in unzoomed CSS pixels. */
import type { DocumentParts, Section } from "@/model/document";

export const PX_PER_TWIP = 1 / 15;
export const PX_PER_EMU = 1 / 9525;

export type Variant = "default" | "first" | "even";
export type StoryKind = "header" | "footer";

export interface PageGeometry {
  width: number;
  height: number;
  /** Left edge and width of the text area, gutter included in the margin. */
  left: number;
  contentWidth: number;
  /** Text area without counting tall headers and footers. */
  top: number;
  bottom: number;
  /** A negative margin in the file: headers may overlap the text. */
  fixedTop: boolean;
  fixedBottom: boolean;
  headerTop: number;
  footerBottom: number;
  columns: {
    count: number;
    /** Of the widest one. */
    width: number;
    space: number;
    separator: boolean;
    /** From the left of the text area. */
    at: { x: number; width: number }[];
    unequal: boolean;
  };
}

export function pageGeometry(section: Section): PageGeometry {
  const { page, margins, columns } = section;
  const px = (twips: number) => twips * PX_PER_TWIP;
  const left = px(margins.left + margins.gutter);
  const contentWidth = Math.max(24, px(page.width) - left - px(margins.right));
  const count = Math.max(1, Math.floor(columns.count || 1));
  const space = count > 1 ? px(columns.space) : 0;
  const equal = Math.max(12, (contentWidth - space * (count - 1)) / count);
  let x = 0;
  const at = count > 1 && columns.widths?.length === count
    ? columns.widths.map((column) => {
      const placed = { x, width: Math.max(12, px(column.width)) };
      x += placed.width + px(column.space);
      return placed;
    })
    : Array.from({ length: count }, (_, index) => ({ x: index * (equal + space), width: equal }));
  const width = Math.max(...at.map((column) => column.width));
  const top = px(Math.abs(margins.top));
  const bottom = px(page.height) - px(Math.abs(margins.bottom));
  return {
    width: px(page.width),
    height: px(page.height),
    left,
    contentWidth,
    top,
    bottom: Math.max(top + 24, bottom),
    fixedTop: margins.top < 0,
    fixedBottom: margins.bottom < 0,
    headerTop: px(margins.header),
    footerBottom: px(margins.footer),
    columns: {
      count,
      space,
      width,
      separator: Boolean(columns.separator),
      at,
      unequal: at.some((column) => Math.abs(column.width - width) > 0.05),
    },
  };
}

/** Story shown by a section, looking back through the previous ones when it has none of its own. */
export function resolveStory(
  sections: readonly Section[],
  index: number,
  kind: StoryKind,
  variant: Variant,
): string | null {
  const key = kind === "header" ? "headers" : "footers";
  for (let current = index; current >= 0; current -= 1) {
    const id = sections[current][key]?.[variant];
    if (id) return id;
  }
  return null;
}

export function storyVariant(section: Section, sectionPage: number, pageNumber: number, evenAndOdd: boolean): Variant {
  if (section.titlePage && sectionPage === 1) return "first";
  return evenAndOdd && pageNumber % 2 === 0 ? "even" : "default";
}

export function sectionById(parts: DocumentParts, id: string): Section | undefined {
  return parts.sections[id];
}

const ROMAN: [number, string][] = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"],
  [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];

/** Page number in the format of the section (`w:pgNumType/@w:fmt`). */
export function formatPageNumber(value: number, format = "decimal"): string {
  switch (format) {
    case "lowerRoman":
    case "upperRoman": {
      if (value < 1 || value > 3999) return String(value);
      let rest = value;
      let text = "";
      for (const [size, digits] of ROMAN) {
        while (rest >= size) {
          text += digits;
          rest -= size;
        }
      }
      return format === "upperRoman" ? text.toUpperCase() : text;
    }
    case "lowerLetter":
    case "upperLetter": {
      if (value < 1) return String(value);
      const letter = String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));
      return format === "upperLetter" ? letter.toUpperCase() : letter;
    }
    case "numberInDash":
      return `- ${value} -`;
    case "decimalZero":
      return value < 10 ? `0${value}` : String(value);
    default:
      return String(value);
  }
}
