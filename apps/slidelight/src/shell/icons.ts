/** Icons of Slidelight on the grid of the suite, see Doclight's `ui/icons.ts`, and those it takes from there. */
import { ICONS as SHARED, type IconShape } from "@/ui/icons";

const { plus, x, undo, redo, image, crop, table, shape, search, bullets, numbers, min, max, restore, link, minus, left, center, right, just, spacing, indent, outdent, shade, borders, rowAbove, rowBelow, colLeft, colRight } = SHARED;
export const ICONS = {
  plus, x, undo, redo, image, crop, table, shape, search, bullets, numbers, min, max, restore, link, minus, left, center, right, just, spacing, indent, outdent, shade, borders, rowAbove, rowBelow, colLeft, colRight,
  script: { h: "M2.5 8.5H10.5M2.5 12.5H10.5M2.5 16.5H8.5", s: "M2 3H11V5H2ZM13 8H19V13H13Z" },
  list: { h: "M9.5 3.5H17.5V8.5H9.5ZM9.5 11.5H17.5V16.5H9.5Z", s: "M2 3H7V9H2ZM2 11H7V13H2Z" },
  slide: { h: "M2.5 4.5H17.5V15.5H2.5Z", s: "M9 7H11V9H13V11H11V13H9V11H7V9H9Z" },
  delSlide: { h: "M2.5 4.5H17.5V15.5H2.5Z", k: "M7 7 13 13M13 7 7 13" },
  dup: { h: "M6.5 6V2.5H17.5V12.5H14", s: "M2 7H13V17H2Z" },
  present: { h: "M2.5 3.5H17.5V14.5H2.5ZM10.5 14.5V18.5", s: "M8 5.5 13.5 9 8 12.5Z" },
  comp: { h: "M2.5 3.5H17.5V16.5H2.5Z", s: "M4 5H9V15H4ZM11 5H16V9H11Z" },
  align: { h: "M2.5 2.5V17.5", s: "M4 4H16V8H4ZM4 12H10V16H4Z" },
  order: { h: "M14 8.5H17.5V17.5H8.5V14", s: "M2 2H12V12H2Z" },
  trash: { h: "M5.5 7V17.5H14.5V7M8.5 9V15M11.5 9V15", s: "M8 2H12V4H17V6H3V4H8Z" },
  bars: { h: "M2.5 2.5V17.5H17.5", s: "M5 10H8V16H5ZM10 5H13V16H10ZM15 12H18V16H15Z" },
  swap: { h: "M2.5 3.5H12.5V11.5H2.5Z", s: "M9 13H15V10.5L19 14 15 17.5V15H9Z" },
  look: { h: "M2.5 2.5H17.5V17.5H2.5Z", s: "M4 4H9V9H4ZM11 11H16V16H11Z" },
  grip: { s: "M7 4H9V6H7ZM11 4H13V6H11ZM7 9H9V11H7ZM11 9H13V11H11ZM7 14H9V16H7ZM11 14H13V16H11Z" },
  layout: { h: "M2.5 3.5H17.5V16.5H2.5ZM2.5 7.5H17.5M9.5 7.5V16.5" },
} satisfies Record<string, IconShape>;
export type GlyphName = keyof typeof ICONS;
